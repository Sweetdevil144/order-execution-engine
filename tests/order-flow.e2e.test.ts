import { Server } from "http";
import WebSocket from "ws";
import supertest from "supertest";
import { buildApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/infrastructure/database";
import { disconnectRedis } from "../src/infrastructure/redis";
import { disconnectPubSub } from "../src/infrastructure/pubsub";
import { closeQueue } from "../src/jobs/queue";
import { createWorker } from "../src/jobs/worker";
import { OrderStatus } from "../src/types/MockDexRouterTypes";
import { describe, it, beforeAll, afterAll, expect } from "@jest/globals";

describe("End-to-end order flow (HTTP + WebSocket)", () => {
  let server: Server;
  let baseUrl: string;
  let worker: ReturnType<typeof createWorker>;

  beforeAll(async () => {
    await connectDatabase();

    const app = await buildApp();
    await new Promise<void>((resolve) => {
      server = app.server;
      server.listen(0, () => resolve());
    });

    const address = server.address();
    if (address && typeof address !== "string") {
      baseUrl = `http://127.0.0.1:${address.port}`;
    } else {
      baseUrl = "http://127.0.0.1:3000";
    }

    worker = createWorker();
  });

  afterAll(async () => {
    if (worker) {
      await worker.close();
    }
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await closeQueue();
    await disconnectPubSub();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it(
    "creates an order, streams lifecycle over WebSocket, and reaches a terminal state",
    async () => {
      const client = supertest(baseUrl);

      const createRes = await client
        .post("/api/orders/execute")
        .send({
          tokenIn: "SOL",
          tokenOut: "USDC",
          amount: 0.01,
        })
        .expect(200);

      const orderId = createRes.body.orderId as string;
      expect(typeof orderId).toBe("string");

      const wsUrl = baseUrl.replace(/^http/, "ws") +
        `/api/orders/execute?orderId=${encodeURIComponent(orderId)}`;

      const stages: string[] = [];
      let finalStatus: OrderStatus | null = null;
      let finalTxHash: string | null = null;

      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error("Timed out waiting for order completion"));
        }, 25000);

        ws.on("message", (data) => {
          try {
            const payload = JSON.parse(String(data));
            if (payload.type === "update" && payload.data) {
              const evt = payload.data as {
                status: OrderStatus;
                data?: {
                  stage?: string;
                  txHash?: string;
                };
              };

              const stage = evt.data?.stage;
              if (stage && !stages.includes(stage)) {
                stages.push(stage);
              }

              if (evt.status === OrderStatus.FILLED || evt.status === OrderStatus.FAILED) {
                finalStatus = evt.status;
                finalTxHash = evt.data?.txHash ?? null;
                clearTimeout(timeout);
                ws.close();
                resolve();
              }
            }
          } catch (err) {
            clearTimeout(timeout);
            ws.close();
            reject(err);
          }
        });

        ws.on("error", (err) => {
          clearTimeout(timeout);
          ws.close();
          reject(err);
        });
      });

      expect(stages).toContain("routing");
      expect(stages).toContain("building");
      expect(finalStatus === OrderStatus.FILLED || finalStatus === OrderStatus.FAILED).toBe(true);

      const finalRes = await supertest(baseUrl)
        .get(`/api/orders/${orderId}`)
        .expect(200);

      expect(finalRes.body.status === "FILLED" || finalRes.body.status === "FAILED").toBe(true);

      if (finalStatus === OrderStatus.FILLED) {
        expect(typeof finalTxHash).toBe("string");
      }
    }
  );
});


