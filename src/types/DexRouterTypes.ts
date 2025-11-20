export interface BasicOrder {
  id: string;
  tokenIn: string;
  tokenOut: string;
  amount: number;
  side: "buy" | "sell";
  slippageBps: number;
  userWallet: string;
  metadata?: Record<string, unknown>;
}

export interface DexQuote {
  dex: "raydium" | "meteora";
  price: number;
  fee: number;
  totalCost: number;
  tokenInMint: string;
  tokenOutMint: string;
  amountInBaseUnits: bigint;
  expectedOutBaseUnits: bigint;
  feeAmountBaseUnits: bigint;
  totalCostBaseUnits: bigint;
  raw?: unknown;
}

export interface RouteDecision {
  dex: "raydium" | "meteora";
  order: BasicOrder;
  bestQuote: DexQuote;
  allQuotes: DexQuote[];
}

export interface ExecutionResult {
  dex: "raydium" | "meteora";
  orderId: string;
  txHash: string;
  executionPrice: number;
  amountInBaseUnits: bigint;
  amountOutBaseUnits: bigint;
  slot?: number;
  blockTime?: number;
}
