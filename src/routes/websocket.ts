import { FastifyInstance } from 'fastify';
import { subscribeToOrder } from '../infrastructure/pubsub';
import { logger } from '../infrastructure/logger';
import { WebSocketMessage, OrderUpdateEvent } from '../types/MockDexRouterTypes';

export async function websocketRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get<{
    Params: { orderId: string };
  }>(
    '/orders/:orderId',
    { websocket: true },
    (socket, request) => {
      const { orderId } = request.params;

      logger.info({ orderId }, 'WebSocket connection established');

      const connectedMessage: WebSocketMessage = {
        type: 'connected',
        data: { message: `Subscribed to order ${orderId}` },
      };
      socket.send(JSON.stringify(connectedMessage));

      const unsubscribe = subscribeToOrder(orderId, (event: OrderUpdateEvent) => {
        logger.debug({ orderId, event }, 'Sending order update via WebSocket');

        const updateMessage: WebSocketMessage = {
          type: 'update',
          data: event,
        };

        try {
          if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(updateMessage));
          }
        } catch (error) {
          logger.error({ error, orderId }, 'Failed to send WebSocket message');
        }
      });

      socket.on('close', async () => {
        logger.info({ orderId }, 'WebSocket connection closed');
        await unsubscribe();
      });

      socket.on('error', (error: unknown) => {
        logger.error({ error, orderId }, 'WebSocket error');
      });

      socket.on('message', (message: unknown) => {
        logger.debug({ orderId, message: String(message) }, 'Received WebSocket message');
      });
    }
  );
}
