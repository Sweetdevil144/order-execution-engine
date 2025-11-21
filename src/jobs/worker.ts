import { Worker, Job } from "bullmq";
import { redis } from "../infrastructure/redis";
import { logger } from "../infrastructure/logger";
import { prisma, connectDatabase } from "../infrastructure/database";
import { publishOrderUpdate } from "../infrastructure/pubsub";
import { MockDexRouter } from "../domain/MockDexRouter";
import { RealDexRouter } from "../domain/DexRouter";
import { DexRouter, selectBestDex } from "../domain/DexRouter";
import { SolanaClient } from "../infrastructure/solana";
import { config } from "../config/env";
import { BasicOrder } from "../types/DexRouterTypes";
import { OrderJobData, OrderStatus } from "../types/MockDexRouterTypes";

let dexRouter: DexRouter;
let solanaClient: SolanaClient | undefined;

if (config.executionMode === "mock") {
  dexRouter = new MockDexRouter();
} else {
  solanaClient = new SolanaClient();
  dexRouter = new RealDexRouter(solanaClient);
}

/**
 * Process order execution jobs
 */
async function processOrderJob(job: Job<OrderJobData>): Promise<void> {
  const { orderId, tokenIn, tokenOut, amount, slippageBps } = job.data;

  logger.info({ orderId, jobId: job.id }, "Processing order job");

  try {
    const baseSlippageBps = slippageBps || 100;
    const normalizedBaseSlippageBps = Math.min(
      Math.max(baseSlippageBps, 50),
      500
    );
    const attemptIndex = job.attemptsMade + 1;
    const effectiveSlippageBps = Math.min(
      normalizedBaseSlippageBps * attemptIndex,
      500
    );

    const orderPayload: BasicOrder = {
      id: orderId,
      tokenIn,
      tokenOut,
      amount,
      side: "sell",
      slippageBps: effectiveSlippageBps,
      userWallet: config.solanaConfigs.walletAddress,
    };

    const quotesPromise = dexRouter.getQuotes(orderPayload);

    const dbUpdateStatus = (async () => {
      await prisma.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.ROUTING },
      });
      await publishOrderUpdate(orderId, OrderStatus.ROUTING, {
        stage: "routing",
      });
      logger.info({ orderId }, "Order status updated to ROUTING");
    })();

    const quotes = await quotesPromise;
    logger.info({ orderId, quotes }, "Received quotes from DEXs");

    const decision = selectBestDex(orderPayload, quotes);
    logger.info({ orderId, selectedDex: decision.dex }, "Selected best DEX");

    const executionPromise = dexRouter.executeSwap(decision);

    const orderUpdateStatus = (async () => {
      await prisma.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.BUILDING },
      });
      await publishOrderUpdate(orderId, OrderStatus.BUILDING, {
        quotes,
        selectedDex: decision.dex,
        stage: "building",
      });
      logger.info({ orderId }, "Order status updated to BUILDING");
    })();

    const execution = await executionPromise;

    await Promise.all([dbUpdateStatus, orderUpdateStatus]);

    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.SUBMITTED,
        selectedDex: execution.dex,
        executionPrice: execution.executionPrice,
        txHash: execution.txHash,
        retryCount: job.attemptsMade,
        failureReason: null,
      } as any,
    });

    await publishOrderUpdate(orderId, OrderStatus.SUBMITTED, {
      dex: execution.dex,
      txHash: execution.txHash,
      stage: "submitted",
    });

    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.CONFIRMED,
      } as any,
    });
    await publishOrderUpdate(orderId, OrderStatus.CONFIRMED, {
      dex: execution.dex,
      txHash: execution.txHash,
      stage: "confirmed",
    });
    logger.info(
      { orderId, txHash: execution.txHash },
      "Order executed successfully"
    );
  } catch (error) {
    logger.error({ error, orderId }, "Order execution failed");

    const attempts = job.opts.attempts ?? 1;
    const isFinalAttempt = job.attemptsMade >= attempts;
    const message = error instanceof Error ? error.message : "Unknown error";

    if (isFinalAttempt) {
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.FAILED,
          failureReason: message,
          retryCount: job.attemptsMade,
        } as any,
      });
      await publishOrderUpdate(orderId, OrderStatus.FAILED, {
        error: message,
        stage: "failed",
      });
    }

    throw error;
  }
}

/**
 * Create and start the worker
 */
export function createWorker(): Worker<OrderJobData> {
  const worker = new Worker<OrderJobData>("execution-queue", processOrderJob, {
    connection: redis,
    concurrency: 20,
    limiter: {
      max: 500,
      duration: 1000,
    },
  });

  worker.on("completed", (job) => {
    logger.info({ jobId: job.id, orderId: job.data.orderId }, "Job completed");
  });

  worker.on("failed", (job, error) => {
    logger.error(
      { jobId: job?.id, orderId: job?.data.orderId, error },
      "Job failed"
    );
  });

  worker.on("error", (error) => {
    logger.error({ error }, "Worker error");
  });

  logger.info("Worker started successfully");

  return worker;
}

/**
 * Main entry point for the worker
 */
async function main() {
  try {
    await connectDatabase();
    const worker = createWorker();

    // Graceful shutdown
    const shutdown = async () => {
      logger.info("Shutting down worker...");
      await worker.close();
      process.exit(0);
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (error) {
    logger.error({ error }, "Failed to start worker");
    process.exit(1);
  }
}

// Run the worker if this file is executed directly
if (require.main === module) {
  main();
}
