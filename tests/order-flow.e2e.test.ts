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

    expect(stages).toBeInstanceOf(Array);
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.some(stage => stage === "building" || stage === "routing")).toBe(true);
    expect([OrderStatus.CONFIRMED, OrderStatus.FAILED]).toContain(finalStatus);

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

    results.forEach(({ status, stages }) => {
      expect(stages.length).toBeGreaterThan(0);
      expect(
        stages.some((stage) => stage === "routing" || stage === "building" || stage === "submitted" || stage === "confirmed")
      ).toBe(true);
      expect([OrderStatus.SUBMITTED, OrderStatus.CONFIRMED, OrderStatus.FAILED]).toContain(status);
    });
  });

  it("returns validation error when creating an order with invalid payload", async () => {
    const client = supertest(baseUrl);

    const res = await client
      .post("/api/orders/execute")
      .send({
        tokenIn: "",
        tokenOut: "USDC",
        amount: 0,
      })
      .expect(400);

    expect(res.body).toBeDefined();
  });

  it("returns 404 for unknown orderId on GET /api/orders/:orderId", async () => {
    const client = supertest(baseUrl);

    const res = await client.get("/api/orders/non-existent-order-id").expect(404);

    expect(res.body).toHaveProperty("error");
  });

  it("sends error and closes WebSocket when orderId query param is missing", async () => {
    const wsUrl = baseUrl.replace(/^http/, "ws") + `/api/orders/execute`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);

      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("Timed out waiting for WebSocket error"));
      }, 5000);

      ws.on("message", (data) => {
        try {
          const payload = JSON.parse(String(data));
          if (payload.type === "error") {
            expect(payload.data?.message).toContain("orderId");
            clearTimeout(timeout);
            ws.close();
            resolve();
          }
        } catch (err) {
          clearTimeout(timeout);
          ws.close();
          reject(err);
        }
      });

      ws.on("close", () => {
        clearTimeout(timeout);
      });

      ws.on("error", (err) => {
        clearTimeout(timeout);
        ws.close();
        reject(err);
      });
    });
  });

  it("handles a burst of concurrent orders without starving any order", async () => {
    const client = supertest(baseUrl);

    const orders = await Promise.all(
      Array.from({ length: 10 }).map((_, i) =>
        client
          .post("/api/orders/execute")
          .send({
            tokenIn: "SOL",
            tokenOut: "USDC",
            amount: 0.01 + i * 0.005,
          })
          .expect(200)
      )
    );

    const orderIds = orders.map((res) => res.body.orderId as string);

    const trackOrder = (orderId: string) =>
      new Promise<{ status: OrderStatus; stages: string[] }>((resolve, reject) => {
        const wsUrl =
          baseUrl.replace(/^http/, "ws") +
          `/api/orders/execute?orderId=${encodeURIComponent(orderId)}`;

        const stages: string[] = [];
        let finalStatus: OrderStatus | null = null;

        const ws = new WebSocket(wsUrl);
        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error(`Timed out for order ${orderId}`));
        }, 30000);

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
      });

    const results = await Promise.all(orderIds.map(trackOrder));

    results.forEach(({ status, stages }) => {
      expect(stages.length).toBeGreaterThan(0);
      expect(
        stages.some((s) => s === "routing" || s === "building" || s === "submitted" || s === "confirmed")
      ).toBe(true);
      expect([OrderStatus.SUBMITTED, OrderStatus.CONFIRMED, OrderStatus.FAILED]).toContain(status);
    });
  });
});
