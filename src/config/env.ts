import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.string().transform(Number).default(6379),
  REDIS_USERNAME: z.string().optional(),
  REDIS_PASSWORD: z.string().optional(),
  PORT: z.string().transform(Number).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  EXECUTION_MODE: z.enum(['mock', 'devnet', 'mainnet']).default('devnet'),
  SOLANA_CLUSTER: z.enum(['devnet', 'mainnet']).default('devnet'),
  SOLANA_RPC_URL: z.string().default('https://api.devnet.solana.com/'),
  SOLANA_WALLET_ADDRESS: z.string(),
  SOLANA_WALLET_PRIVATE_KEY: z.string(),
  RAYDIUM_POOL_ID_SOL_USDC: z.string(),
  METEORA_POOL_PUBKEY_SOL_USDC: z.string(),
  USDC_MINT: z.string(),
  WSOL_MINT: z.string(),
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
    username: vars.data.REDIS_USERNAME,
    password: vars.data.REDIS_PASSWORD,
  },
  server: {
    port: vars.data.PORT,
  },
  solanaConfigs : {
    cluster: vars.data.SOLANA_CLUSTER,
    rpcUrl: vars.data.SOLANA_RPC_URL,
    walletAddress: vars.data.SOLANA_WALLET_ADDRESS,
    walletPrivateKey: vars.data.SOLANA_WALLET_PRIVATE_KEY,
    raydiumPoolIdSolUsdc: vars.data.RAYDIUM_POOL_ID_SOL_USDC,
    meteoraPoolPubkeySolUsdc: vars.data.METEORA_POOL_PUBKEY_SOL_USDC,
    usdcMint: vars.data.USDC_MINT,
    wsolMint: vars.data.WSOL_MINT,
  },
  executionMode: vars.data.EXECUTION_MODE,
  env: vars.data.NODE_ENV,
};
