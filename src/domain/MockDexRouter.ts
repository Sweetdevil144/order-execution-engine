import { logger } from "../infrastructure/logger";
import { DexRouter } from "./DexRouter";
import {
  BasicOrder,
  DexQuote,
  ExecutionResult,
  RouteDecision,
} from "../types/DexRouterTypes";
import {
  SOL_TOKEN_DECIMALS,
  USDC_TOKEN_DECIMALS,
  SOL_TOKEN_MINT,
  USDC_TOKEN_MINT,
} from "../utils/constants";

export class MockDexRouter implements DexRouter {
  private readonly BASE_PRICES: Record<string, number> = {
    "SOL-USDC": 100,
    "USDC-SOL": 0.01,
    "SOL-USDT": 100,
    "USDT-SOL": 0.01,
  };

  /**
   * Get a quote from Raydium DEX
   */
  async getRaydiumQuote(
    order: BasicOrder
  ): Promise<DexQuote> {
    await this.delay(10);

    const pair = `${order.tokenIn}-${order.tokenOut}`;
    const basePrice = this.BASE_PRICES[pair] || 1;

    // Add some random variance (±5%)
    const variance = 1 + (Math.random() * 0.1 - 0.05);
    const price = basePrice * variance;

    const { amountInBaseUnits, expectedOutBaseUnits } = this.toBaseUnits(
      order,
      price
    );
    const feeBps = 25 + Math.floor(Math.random() * 11) - 5;
    const feeAmountBaseUnits =
      (amountInBaseUnits * BigInt(feeBps)) / BigInt(10000);
    const totalCostBaseUnits = amountInBaseUnits + feeAmountBaseUnits;

    logger.debug(
      {
        orderId: order.id,
        dex: "raydium",
        price,
        amount: order.amount,
      },
      "Raydium quote generated"
    );

    return {
      dex: "raydium",
      price,
      fee: Number(feeAmountBaseUnits) / 10 ** this.getInputDecimals(order),
      totalCost:
        Number(totalCostBaseUnits) / 10 ** this.getInputDecimals(order),
      tokenInMint: this.getTokenInMint(order),
      tokenOutMint: this.getTokenOutMint(order),
      amountInBaseUnits,
      expectedOutBaseUnits,
      feeAmountBaseUnits,
      totalCostBaseUnits,
      raw: null,
    };
  }

  /**
   * Get a quote from Meteora DEX
   */
  async getMeteoraQuote(
    order: BasicOrder
  ): Promise<DexQuote> {
    await this.delay(10);

    const pair = `${order.tokenIn}-${order.tokenOut}`;
    const basePrice = this.BASE_PRICES[pair] || 1;

    // Add some random variance (±5%), slightly different from Raydium
    const variance = 1 + (Math.random() * 0.1 - 0.05);
    const price = basePrice * variance;

    const { amountInBaseUnits, expectedOutBaseUnits } = this.toBaseUnits(
      order,
      price
    );
    const feeBps = 25 + Math.floor(Math.random() * 11) - 5;
    const feeAmountBaseUnits =
      (amountInBaseUnits * BigInt(feeBps)) / BigInt(10000);
    const totalCostBaseUnits = amountInBaseUnits + feeAmountBaseUnits;

    logger.debug(
      {
        orderId: order.id,
        dex: "meteora",
        price,
        amount: order.amount,
      },
      "Meteora quote generated"
    );

    return {
      dex: "meteora",
      price,
      fee: Number(feeAmountBaseUnits) / 10 ** this.getInputDecimals(order),
      totalCost:
        Number(totalCostBaseUnits) / 10 ** this.getInputDecimals(order),
      tokenInMint: this.getTokenInMint(order),
      tokenOutMint: this.getTokenOutMint(order),
      amountInBaseUnits,
      expectedOutBaseUnits,
      feeAmountBaseUnits,
      totalCostBaseUnits,
      raw: null,
    };
  }

  /**
   * Execute a swap on the selected DEX
   */
  async executeSwap(
    decision: RouteDecision
  ): Promise<ExecutionResult> {
    const { order, dex, bestQuote } = decision;

    logger.info({ dex, orderId: order.id }, "Executing swap");

    await this.delay(200);

    const txHash = this.generateTxHash();
    const executionPrice =
      Number(bestQuote.expectedOutBaseUnits) /
      Number(bestQuote.amountInBaseUnits || BigInt(1));

    logger.info(
      { dex, orderId: order.id, txHash },
      "Swap executed successfully"
    );
    return {
      dex,
      orderId: order.id,
      txHash,
      executionPrice,
      amountInBaseUnits: bestQuote.amountInBaseUnits,
      amountOutBaseUnits: bestQuote.expectedOutBaseUnits,
    };
  }

  async getQuotes(order: BasicOrder): Promise<DexQuote[]> {
    const [raydiumQuote, meteoraQuote] = await Promise.all([
      this.getRaydiumQuote(order),
      this.getMeteoraQuote(order),
    ]);

    return [raydiumQuote, meteoraQuote];
  }

  /**
   * Helper method to simulate delays
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Generate a fake transaction hash
   */
  private generateTxHash(): string {
    const chars = "0123456789abcdef";
    let hash = "";
    for (let i = 0; i < 64; i++) {
      hash += chars[Math.floor(Math.random() * chars.length)];
    }
    return hash;
  }

  private getTokenInMint(order: BasicOrder): string {
    if (order.tokenIn === "SOL") return SOL_TOKEN_MINT.toBase58();
    if (order.tokenIn === "USDC") return USDC_TOKEN_MINT.toBase58();
    return order.tokenIn;
  }

  private getTokenOutMint(order: BasicOrder): string {
    if (order.tokenOut === "SOL") return SOL_TOKEN_MINT.toBase58();
    if (order.tokenOut === "USDC") return USDC_TOKEN_MINT.toBase58();
    return order.tokenOut;
  }

  private getInputDecimals(order: BasicOrder): number {
    if (order.tokenIn === "SOL") return SOL_TOKEN_DECIMALS;
    if (order.tokenIn === "USDC") return USDC_TOKEN_DECIMALS;
    return 9;
  }

  private getOutputDecimals(order: BasicOrder): number {
    if (order.tokenOut === "SOL") return SOL_TOKEN_DECIMALS;
    if (order.tokenOut === "USDC") return USDC_TOKEN_DECIMALS;
    return 9;
  }

  private toBaseUnits(order: BasicOrder, price: number): {
    amountInBaseUnits: bigint;
    expectedOutBaseUnits: bigint;
  } {
    const inDecimals = this.getInputDecimals(order);
    const outDecimals = this.getOutputDecimals(order);

    const amountInBaseUnits = BigInt(
      Math.trunc(order.amount * 10 ** inDecimals)
    );

    const amountOut = order.amount * price;
    const expectedOutBaseUnits = BigInt(
      Math.trunc(amountOut * 10 ** outDecimals)
    );

    return { amountInBaseUnits, expectedOutBaseUnits };
  }
}
