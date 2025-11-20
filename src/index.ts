import { buildApp } from './app';
import { config } from './config/env';
import { connectDatabase, disconnectDatabase } from './infrastructure/database';
import { disconnectRedis } from './infrastructure/redis';
import { disconnectPubSub } from './infrastructure/pubsub';
import { closeQueue } from './jobs/queue';
import { createWorker } from './jobs/worker';
import { logger } from './infrastructure/logger';
import { warmExternalServices } from './infrastructure/healthcheck';

async function start() {
  try {
    await connectDatabase();

    await warmExternalServices();

    const app = await buildApp();

    const worker = createWorker();

    await app.listen({
      port: config.server.port,
      host: '0.0.0.0',
    });

    logger.info(
      { port: config.server.port },
      `Server listening on http://localhost:${config.server.port}`
    );

    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Shutting down gracefully...');

      try {
        await app.close();
        logger.info('Fastify server closed');

        await worker.close();
        logger.info('Worker closed');

        await closeQueue();
        logger.info('Queue closed');

        await disconnectDatabase();

        await disconnectRedis();

        await disconnectPubSub();

        logger.info('Shutdown complete');
        process.exit(0);
      } catch (error) {
        logger.error({ error }, 'Error during shutdown');
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error({ error }, 'Failed to start server');
    process.exit(1);
  }
}

start();
