import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.string().transform(Number).default(6379),
  PORT: z.string().transform(Number).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});

const vars = envSchema.safeParse(process.env);

if (!vars.success) {
  console.error('Environment validation failed:', vars.error.format());
  process.exit(1);
}

export const config = {
  database: {
    url: vars.data.DATABASE_URL,
  },
  redis: {
    host: vars.data.REDIS_HOST,
    port: vars.data.REDIS_PORT,
  },
  server: {
    port: vars.data.PORT,
  },
  env: vars.data.NODE_ENV,
};
