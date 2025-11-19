import { Worker, Job } from 'bullmq';
import { redis } from '../infrastructure/redis';
import { logger } from '../infrastructure/logger';
import { prisma, connectDatabase } from '../infrastructure/database';
import { publishOrderUpdate } from '../infrastructure/pubsub';
import { MockDexRouter } from '../domain/MockDexRouter';
import { OrderJobData, OrderStatus } from '../types';

const dexRouter = new MockDexRouter();

/**
 * Process order execution jobs
 */
async function processOrderJob(job: Job<OrderJobData>): Promise<void> {
  const { orderId, tokenIn, tokenOut, amount } = job.data;

  logger.info({ orderId, jobId: job.id }, 'Processing order job');

  try {
    // Update status to ROUTING
    await prisma.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.ROUTING },
    });
    await publishOrderUpdate(orderId, OrderStatus.ROUTING);
    logger.info({ orderId }, 'Order status updated to ROUTING');

    // Get quotes from both DEXs in parallel
    const [raydiumQuote, meteoraQuote] = await Promise.all([
      dexRouter.getRaydiumQuote(tokenIn, tokenOut, amount),
      dexRouter.getMeteoraQuote(tokenIn, tokenOut, amount),
    ]);

    const quotes = [raydiumQuote, meteoraQuote];
    logger.info({ orderId, quotes }, 'Received quotes from DEXs');

    // Select best price
    const bestQuote = dexRouter.selectBestDex(quotes);
    logger.info({ orderId, selectedDex: bestQuote.dex }, 'Selected best DEX');

    // Update status to BUILDING
    await prisma.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.BUILDING },
    });
    await publishOrderUpdate(orderId, OrderStatus.BUILDING, {
      quotes,
      selectedDex: bestQuote.dex,
    });
    logger.info({ orderId }, 'Order status updated to BUILDING');

    // Execute swap
    const order = await prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new Error(`Order ${orderId} not found`);
    }

    const txHash = await dexRouter.executeSwap(bestQuote.dex, {
      id: order.id,
      tokenIn: order.tokenIn,
      tokenOut: order.tokenOut,
      amount: order.amount,
    });

    // Update status to FILLED
    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.FILLED,
        txHash,
      },
    });
    await publishOrderUpdate(orderId, OrderStatus.FILLED, {
      dex: bestQuote.dex,
      txHash,
    });
    logger.info({ orderId, txHash }, 'Order executed successfully');
  } catch (error) {
    // Error handling: Update status to FAILED
    logger.error({ error, orderId }, 'Order execution failed');

    await prisma.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.FAILED },
    });
    await publishOrderUpdate(orderId, OrderStatus.FAILED, {
      error: error instanceof Error ? error.message : 'Unknown error',
    });

    throw error; // Re-throw to mark job as failed
  }
}

/**
 * Create and start the worker
 */
export function createWorker(): Worker<OrderJobData> {
  const worker = new Worker<OrderJobData>('execution-queue', processOrderJob, {
    connection: redis,
    concurrency: 10, // Process up to 10 jobs concurrently
    limiter: {
      max: 100, // Max 100 jobs
      duration: 60000, // Per 60 seconds (1 minute)
    },
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id, orderId: job.data.orderId }, 'Job completed');
  });

  worker.on('failed', (job, error) => {
    logger.error(
      { jobId: job?.id, orderId: job?.data.orderId, error },
      'Job failed'
    );
  });

  worker.on('error', (error) => {
    logger.error({ error }, 'Worker error');
  });

  logger.info('Worker started successfully');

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
      logger.info('Shutting down worker...');
      await worker.close();
      process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (error) {
    logger.error({ error }, 'Failed to start worker');
    process.exit(1);
  }
}

// Run the worker if this file is executed directly
if (require.main === module) {
  main();
}
