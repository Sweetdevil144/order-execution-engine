import { Queue } from 'bullmq';
import { redis } from '../infrastructure/redis';
import { logger } from '../infrastructure/logger';
import { OrderJobData } from '../types/MockDexRouterTypes';

export const executionQueue = new Queue<OrderJobData>('execution-queue', {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1000,
    },
    removeOnComplete: {
      count: 100,
      age: 24 * 3600,
    },
    removeOnFail: {
      count: 100,
      age: 7 * 24 * 3600,
    },
  },
});

executionQueue.on('error', (error) => {
  logger.error({ error }, 'Execution queue error');
});

/**
 * Add a new order job to the queue
 */
export async function addOrderJob(data: OrderJobData): Promise<void> {
  try {
    await executionQueue.add('execute-order', data, {
      jobId: data.orderId,
    });
    logger.info({ orderId: data.orderId }, 'Order job added to queue');
  } catch (error) {
    logger.error({ error, orderId: data.orderId }, 'Failed to add order job to queue');
    throw error;
  }
}

/**
 * Close the queue gracefully
 */
export async function closeQueue(): Promise<void> {
  try {
    await executionQueue.close();
    logger.info('Execution queue closed');
  } catch (error) {
    logger.error({ error }, 'Failed to close execution queue');
    throw error;
  }
}
