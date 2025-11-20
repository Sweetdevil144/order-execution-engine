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
  const { orderId, tokenIn, tokenOut, amount } = job.data;

  logger.info({ orderId, jobId: job.id }, "Processing order job");

  try {
    await prisma.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.ROUTING },
    });
    await publishOrderUpdate(orderId, OrderStatus.ROUTING, {
      stage: "routing",
    });
    logger.info({ orderId }, "Order status updated to ROUTING");

    const orderPayload: BasicOrder = {
      id: orderId,
      tokenIn,
      tokenOut,
      amount,
      side: "sell",
      slippageBps: 100,
      userWallet: config.solanaConfigs.walletAddress,
    };

    const quotes = await dexRouter.getQuotes(orderPayload);
    logger.info({ orderId, quotes }, "Received quotes from DEXs");

    const decision = selectBestDex(orderPayload, quotes);
    logger.info({ orderId, selectedDex: decision.dex }, "Selected best DEX");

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

    const order = await prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new Error(`Order ${orderId} not found`);
    }

    const execution = await dexRouter.executeSwap(decision);

    await publishOrderUpdate(orderId, OrderStatus.BUILDING, {
      dex: execution.dex,
      stage: "submitted",
    });

    // Update status to FILLED
    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.FILLED,
        txHash: execution.txHash,
      },
    });
    await publishOrderUpdate(orderId, OrderStatus.FILLED, {
      dex: execution.dex,
      txHash: execution.txHash,
      stage: "confirmed",
    });
    logger.info({ orderId, txHash: execution.txHash }, "Order executed successfully");
  } catch (error) {
    // Error handling: Update status to FAILED
    logger.error({ error, orderId }, "Order execution failed");

    await prisma.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.FAILED },
    });
    await publishOrderUpdate(orderId, OrderStatus.FAILED, {
      error: error instanceof Error ? error.message : "Unknown error",
    });

    throw error; // Re-throw to mark job as failed
  }
}

/**
 * Create and start the worker
 */
export function createWorker(): Worker<OrderJobData> {
  const worker = new Worker<OrderJobData>("execution-queue", processOrderJob, {
    connection: redis,
    concurrency: 10, // Process up to 10 jobs concurrently
    limiter: {
      max: 100, // Max 100 jobs
      duration: 60000, // Per 60 seconds (1 minute)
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
