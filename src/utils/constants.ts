import { PublicKey } from "@solana/web3.js";
import { NATIVE_MINT } from "@solana/spl-token";

export const LOCALNET_RPC_URL = "http://localhost:8899";
export const DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";

export const DEFAULT_COMMITMENT_LEVEL = "confirmed";
export const DEFAULT_SEND_TX_MAX_RETRIES = 3;

export const SOL_TOKEN_MINT = NATIVE_MINT;
export const USDC_TOKEN_MINT = new PublicKey(
  "USDCoctVLVnvTXBEuP9s8hntucdJokbo17RwHuNXemT"
);
export const SOL_TOKEN_DECIMALS = 9;
export const USDC_TOKEN_DECIMALS = 6;
