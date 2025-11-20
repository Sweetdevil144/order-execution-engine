import { describe, it, expect, jest } from "@jest/globals";

// We mock bullmq so we can inspect how the queue and worker are configured
describe("queue behaviour and configuration", () => {
  it("configures execution queue with 3 attempts and exponential backoff", async () => {
    let capturedOpts: any;

    jest.resetModules();
    jest.doMock("bullmq", () => {
      class QueueMock {
        name: string;
        opts: any;
        constructor(name: string, opts: any) {
          this.name = name;
          this.opts = opts;
          capturedOpts = opts;
        }
        add() {
          return Promise.resolve();
        }
        close() {
          return Promise.resolve();
        }
        on() {}
      }
      return { Queue: QueueMock };
    });

    const { executionQueue } = await import("../src/jobs/queue");

    expect(executionQueue).toBeDefined();
    expect(capturedOpts.defaultJobOptions.attempts).toBe(3);
    expect(capturedOpts.defaultJobOptions.backoff).toEqual({
      type: "exponential",
      delay: 1000,
    });
  });

  it("addOrderJob forwards jobId and surfaces errors", async () => {
    let addedJob: { name: string; data: any; opts: any } | null = null;

    jest.resetModules();
    jest.doMock("bullmq", () => {
      class QueueMock {
        add(name: string, data: any, opts: any) {
          addedJob = { name, data, opts };
          return Promise.resolve();
        }
        close() {
          return Promise.resolve();
        }
        on() {}
      }
      return { Queue: QueueMock };
    });

    const { addOrderJob } = await import("../src/jobs/queue");

    const payload = {
      orderId: "order-1",
      tokenIn: "SOL",
      tokenOut: "USDC",
      amount: 1,
      slippageBps: 150,
    };

    await addOrderJob(payload);

    expect(addedJob).not.toBeNull();
    expect(addedJob!.name).toBe("execute-order");
    expect(addedJob!.opts.jobId).toBe("order-1");

    // Now force an error and ensure it is thrown
    jest.resetModules();
    jest.doMock("bullmq", () => {
      class QueueMock {
        add() {
          return Promise.reject(new Error("queue error"));
        }
        close() {
          return Promise.resolve();
        }
        on() {}
      }
      return { Queue: QueueMock };
    });

    const { addOrderJob: addOrderJobWithError } = await import("../src/jobs/queue");

    await expect(
      addOrderJobWithError(payload)
    ).rejects.toThrow("queue error");
  });
});


