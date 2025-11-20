import { prisma } from './database';
import { redis } from './redis';
import { logger } from './logger';

export async function warmExternalServices(): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    logger.info('Supabase/PostgreSQL ping successful');
  } catch (error) {
    logger.warn({ error }, 'Supabase/PostgreSQL ping failed');
  }

  try {
    const pong = await redis.ping();
    logger.info({ pong }, 'Redis ping successful');
  } catch (error) {
    logger.warn({ error }, 'Redis ping failed');
  }
}


