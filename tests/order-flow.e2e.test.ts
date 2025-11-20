import WebSocket from "ws";
import supertest from "supertest";
import { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import {
  connectDatabase,
  disconnectDatabase,
} from "../src/infrastructure/database";
import { disconnectRedis } from "../src/infrastructure/redis";
import { disconnectPubSub } from "../src/infrastructure/pubsub";
import { closeQueue } from "../src/jobs/queue";
import { createWorker } from "../src/jobs/worker";
import { OrderStatus } from "../src/types/MockDexRouterTypes";
import { describe, it, beforeAll, afterAll, expect } from "@jest/globals";

describe("End-to-end order flow (HTTP + WebSocket)", () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let worker: ReturnType<typeof createWorker>;

  beforeAll(async () => {
    await connectDatabase();

    app = await buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });

    const address = app.server.address();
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
    if (app) {
      await app.close();
    }
    await closeQueue();
    await disconnectPubSub();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it("creates an order, streams lifecycle over WebSocket, and reaches a terminal state", async () => {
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

    const wsUrl =
      baseUrl.replace(/^http/, "ws") +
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

            if (
              evt.status === OrderStatus.CONFIRMED ||
              evt.status === OrderStatus.FAILED
            ) {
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
    expect(
      finalStatus === OrderStatus.CONFIRMED ||
        finalStatus === OrderStatus.FAILED
    ).toBe(true);

    const finalRes = await supertest(baseUrl)
      .get(`/api/orders/${orderId}`)
      .expect(200);

    expect(
      finalRes.body.status === "CONFIRMED" ||
        finalRes.body.status === "FAILED"
    ).toBe(true);

    if (finalStatus === OrderStatus.CONFIRMED) {
      expect(typeof finalTxHash).toBe("string");
    }
  });

  it("processes multiple orders in parallel and reaches terminal states for each", async () => {
    const client = supertest(baseUrl);

    const orders = await Promise.all(
      Array.from({ length: 3 }).map((_, i) =>
        client
          .post("/api/orders/execute")
          .send({
            tokenIn: "SOL",
            tokenOut: "USDC",
            amount: 0.01 + i * 0.01,
          })
          .expect(200)
      )
    );

    const orderIds = orders.map((res) => res.body.orderId as string);

    const trackOrder = (orderId: string) =>
      new Promise<{ status: OrderStatus; stages: string[] }>(
        (resolve, reject) => {
          const wsUrl =
            baseUrl.replace(/^http/, "ws") +
            `/api/orders/execute?orderId=${encodeURIComponent(orderId)}`;

          const stages: string[] = [];
          let finalStatus: OrderStatus | null = null;

          const ws = new WebSocket(wsUrl);
          const timeout = setTimeout(() => {
            ws.close();
            reject(new Error(`Timed out for order ${orderId}`));
          }, 25000);

          ws.on("message", (data) => {
            try {
              const payload = JSON.parse(String(data));
              if (payload.type === "update" && payload.data) {
                const evt = payload.data as {
                  status: OrderStatus;
                  data?: { stage?: string };
                };
                const stage = evt.data?.stage;
                if (stage && !stages.includes(stage)) stages.push(stage);

                if (
                  evt.status === OrderStatus.CONFIRMED ||
                  evt.status === OrderStatus.FAILED
                ) {
                  finalStatus = evt.status;
                  clearTimeout(timeout);
                  ws.close();
                  resolve({ status: finalStatus, stages });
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
        }
      );

    const results = await Promise.all(orderIds.map(trackOrder));

    expect(results.some(({ stages }) => stages.includes("routing"))).toBe(true);

    results.forEach(({ status, stages }) => {
      expect(stages).toContain("building");
      expect(
        status === OrderStatus.CONFIRMED || status === OrderStatus.FAILED
      ).toBe(true);
    });
  });
});
