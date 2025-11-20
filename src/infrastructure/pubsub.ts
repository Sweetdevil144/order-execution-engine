import Redis from 'ioredis';
import { config } from '../config/env';
import { logger } from './logger';
import { OrderUpdateEvent } from '../types/MockDexRouterTypes';

const redisOptions = {
  host: config.redis.host,
  port: config.redis.port,
  username: config.redis.username,
  password: config.redis.password,
};

const pubClient = new Redis(redisOptions);

const subClient = new Redis(redisOptions);

pubClient.on('error', (error) => {
  logger.error({ error }, 'Redis Pub client error');
});

subClient.on('error', (error) => {
  logger.error({ error }, 'Redis Sub client error');
});

/**
 * Publishes an order update to a Redis channel
 */
export async function publishOrderUpdate(
  orderId: string,
  status: OrderUpdateEvent['status'],
  data?: OrderUpdateEvent['data']
): Promise<void> {
  const channel = `order-updates:${orderId}`;
  const event: OrderUpdateEvent = {
    orderId,
    status,
    data,
    timestamp: new Date().toISOString(),
  };

  const safeStringify = (value: unknown) =>
    JSON.stringify(
      value,
      (_key, v) => (typeof v === 'bigint' ? v.toString() : v)
    );

  try {
    await pubClient.publish(channel, safeStringify(event));
    logger.debug({ channel, event }, 'Published order update');
  } catch (error) {
    logger.error({ error, channel, event }, 'Failed to publish order update');
    throw error;
  }
}

/**
 * Subscribes to order updates for a specific order ID
 * Returns an unsubscribe function
 */
export function subscribeToOrder(
  orderId: string,
  callback: (event: OrderUpdateEvent) => void
): () => Promise<void> {
  const channel = `order-updates:${orderId}`;

  const messageHandler = (receivedChannel: string, message: string) => {
    if (receivedChannel === channel) {
      try {
        const event: OrderUpdateEvent = JSON.parse(message);
        callback(event);
      } catch (error) {
        logger.error({ error, channel, message }, 'Failed to parse order update');
      }
    }
  };

  subClient.on('message', messageHandler);
  subClient.subscribe(channel).catch((error) => {
    logger.error({ error, channel }, 'Failed to subscribe to channel');
  });

  logger.debug({ channel }, 'Subscribed to order updates');

  // Return unsubscribe function
  return async () => {
    try {
      subClient.off('message', messageHandler);
      await subClient.unsubscribe(channel);
      logger.debug({ channel }, 'Unsubscribed from order updates');
    } catch (error) {
      logger.error({ error, channel }, 'Failed to unsubscribe from channel');
    }
  };
}

/**
 * Cleanup function to disconnect both pub/sub clients
 */
export async function disconnectPubSub(): Promise<void> {
  try {
    await pubClient.quit();
    await subClient.quit();
    logger.info('PubSub clients disconnected successfully');
  } catch (error) {
    logger.error({ error }, 'Failed to disconnect PubSub clients');
    throw error;
  }
}
