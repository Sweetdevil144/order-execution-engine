import { FastifyInstance } from 'fastify';
import { prisma } from '../infrastructure/database';
import { addOrderJob } from '../jobs/queue';
import { logger } from '../infrastructure/logger';
import { subscribeToOrder } from '../infrastructure/pubsub';
import {
  ExecuteOrderSchema,
  ExecuteOrderRequest,
  ExecuteOrderResponse,
  OrderStatus,
  OrderUpdateEvent,
  WebSocketMessage,
} from '../types/MockDexRouterTypes';

export async function orderRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.route<{
    Body: ExecuteOrderRequest;
    Reply: ExecuteOrderResponse | { error: string; message?: string };
  }>({
    method: 'POST',
    url: '/api/orders/execute',
    schema: {
      body: {
        type: 'object',
        required: ['tokenIn', 'tokenOut', 'amount'],
        properties: {
          tokenIn: { type: 'string', minLength: 1 },
          tokenOut: { type: 'string', minLength: 1 },
          amount: { type: 'number', minimum: 0.000001 },
          slippageBps: { type: 'number', minimum: 1, maximum: 5000 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            orderId: { type: 'string' },
          },
        },
      },
    },
    handler: async (request, reply) => {
      try {
        const validatedData = ExecuteOrderSchema.parse(request.body);
        logger.info({ body: validatedData }, 'Received order execution request');

        const order = await prisma.order.create({
          data: {
            status: OrderStatus.PENDING,
            tokenIn: validatedData.tokenIn,
            tokenOut: validatedData.tokenOut,
            amount: validatedData.amount,
            slippageBps: validatedData.slippageBps,
          },
        });

        logger.info({ orderId: order.id }, 'Order created in database');

        await addOrderJob({
          orderId: order.id,
          tokenIn: order.tokenIn,
          tokenOut: order.tokenOut,
          amount: order.amount,
          slippageBps: order.slippageBps,
        });

        return reply.code(200).send({ orderId: order.id });
      } catch (error) {
        logger.error({ error }, 'Failed to execute order');
        throw error;
      }
    },
  });

  fastify.route<{
    Querystring: { orderId?: string };
  }>({
    method: 'GET',
    url: '/api/orders/execute',
    handler: async (_request, reply) => {
      return reply.code(400).send({ error: 'WebSocket endpoint only' });
    },
    wsHandler: (socket, request) => {
      const { orderId } = request.query as { orderId?: string };

      if (!orderId) {
        const errorMessage: WebSocketMessage = {
          type: 'error',
          data: { message: 'orderId query parameter is required' },
        };
        socket.send(JSON.stringify(errorMessage));
        socket.close();
        return;
      }

      logger.info({ orderId }, 'WebSocket connection established on /api/orders/execute');

      const connectedMessage: WebSocketMessage = {
        type: 'connected',
        data: { message: `Subscribed to order ${orderId}` },
      };
      socket.send(JSON.stringify(connectedMessage));

      const unsubscribe = subscribeToOrder(orderId, (event: OrderUpdateEvent) => {
        logger.debug({ orderId, event }, 'Sending order update via WebSocket (execute endpoint)');

        const updateMessage: WebSocketMessage = {
          type: 'update',
          data: event,
        };

        try {
          if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(updateMessage));
          }
        } catch (error) {
          logger.error({ error, orderId }, 'Failed to send WebSocket message (execute endpoint)');
        }
      });

      socket.on('close', async () => {
        logger.info({ orderId }, 'WebSocket connection closed on /api/orders/execute');
        await unsubscribe();
      });

      socket.on('error', (error: unknown) => {
        logger.error({ error, orderId }, 'WebSocket error on /api/orders/execute');
      });
    },
  });

  /**
   * GET /api/orders/:orderId
   * Get order details by ID
   */
  fastify.get<{
    Params: { orderId: string };
  }>('/api/orders/:orderId', {
    schema: {
      params: {
        type: 'object',
        required: ['orderId'],
        properties: {
          orderId: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { orderId } = request.params;

      const order = await prisma.order.findUnique({
        where: { id: orderId },
      });

      if (!order) {
        return reply.code(404).send({ error: 'Order not found' });
      }

      return reply.code(200).send(order);
    },
  });
}
