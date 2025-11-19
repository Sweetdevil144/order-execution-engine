import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { logger } from './infrastructure/logger';
import { orderRoutes } from './routes/orders';
import { websocketRoutes } from './routes/websocket';
import { config } from './config/env';

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: config.env === 'production' ? 'info' : 'debug',
      transport: config.env === 'development' ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss Z',
          ignore: 'pid,hostname',
        },
      } : undefined,
    },
    requestIdLogLabel: 'requestId',
    disableRequestLogging: false,
    requestIdHeader: 'x-request-id',
  });

  await app.register(cors, {
    origin: true,
  });

  await app.register(websocket);

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof ZodError) {
      logger.error({ error: error.issues, requestId: request.id }, 'Validation error');
      return reply.code(400).send({
        error: 'Validation Error',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const err = error as any;

    if (err.validation) {
      logger.error({ error: err.validation, requestId: request.id }, 'Validation error');
      return reply.code(400).send({
        error: 'Validation Error',
        details: err.validation,
      });
    }

    logger.error(
      {
        error: {
          message: err.message,
          stack: err.stack,
          code: err.code,
        },
        requestId: request.id,
      },
      'Unhandled error'
    );

    const statusCode = err.statusCode || 500;
    return reply.code(statusCode).send({
      error: statusCode >= 500 ? 'Internal Server Error' : err.message,
      requestId: request.id,
    });
  });

  await app.register(orderRoutes);
  await app.register(websocketRoutes);

  app.get('/health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() };
  });

  app.setNotFoundHandler((request, reply) => {
    logger.warn({ url: request.url, method: request.method }, 'Route not found');
    return reply.code(404).send({
      error: 'Not Found',
      message: `Route ${request.method} ${request.url} not found`,
    });
  });

  return app;
}
