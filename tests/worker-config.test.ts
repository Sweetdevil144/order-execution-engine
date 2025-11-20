import { describe, it, expect, jest } from "@jest/globals";

describe("worker configuration", () => {
  it("creates worker with concurrency 10 and rate limit 100 jobs/minute", async () => {
    let capturedOpts: any;

    jest.resetModules();
    jest.doMock("bullmq", () => {
      class WorkerMock {
        opts: any;
        constructor(_name: string, _processor: any, opts: any) {
          this.opts = opts;
          capturedOpts = opts;
        }
        close() {
          return Promise.resolve();
        }
        on() {}
      }
      return { Worker: WorkerMock };
    });

    const { createWorker } = await import("../src/jobs/worker");

    const worker = createWorker() as any;
    expect(worker).toBeDefined();
    expect(capturedOpts.concurrency).toBe(10);
    expect(capturedOpts.limiter).toEqual({
      max: 100,
      duration: 60000,
    });
  });
});


