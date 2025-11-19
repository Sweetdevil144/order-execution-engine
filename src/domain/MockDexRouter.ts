import { logger } from '../infrastructure/logger';
import { DexQuote } from '../types';

interface Order {
  id: string;
  tokenIn: string;
  tokenOut: string;
  amount: number;
}

export class MockDexRouter {
  private readonly BASE_PRICES: Record<string, number> = {
    'SOL-USDC': 100,
    'USDC-SOL': 0.01,
    'SOL-USDT': 100,
    'USDT-SOL': 0.01,
  };

  /**
   * Get a quote from Raydium DEX
   */
  async getRaydiumQuote(
    tokenIn: string,
    tokenOut: string,
    amount: number
  ): Promise<DexQuote> {
    // Simulate network delay
    await this.delay(200);

    const pair = `${tokenIn}-${tokenOut}`;
    const basePrice = this.BASE_PRICES[pair] || 1;

    // Add some random variance (±5%)
    const variance = 1 + (Math.random() * 0.1 - 0.05);
    const price = basePrice * variance;

    // Raydium fee: 0.25%
    const fee = amount * price * 0.0025;
    const totalCost = amount * price + fee;

    logger.debug(
      { tokenIn, tokenOut, amount, price, fee, totalCost },
      'Raydium quote generated'
    );

    return {
      dex: 'raydium',
      price,
      fee,
      totalCost,
    };
  }

  /**
   * Get a quote from Meteora DEX
   */
  async getMeteoraQuote(
    tokenIn: string,
    tokenOut: string,
    amount: number
  ): Promise<DexQuote> {
    // Simulate network delay
    await this.delay(200);

    const pair = `${tokenIn}-${tokenOut}`;
    const basePrice = this.BASE_PRICES[pair] || 1;

    // Add some random variance (±5%), slightly different from Raydium
    const variance = 1 + (Math.random() * 0.1 - 0.05);
    const price = basePrice * variance;

    // Meteora fee: 0.30% (slightly higher than Raydium)
    const fee = amount * price * 0.003;
    const totalCost = amount * price + fee;

    logger.debug(
      { tokenIn, tokenOut, amount, price, fee, totalCost },
      'Meteora quote generated'
    );

    return {
      dex: 'meteora',
      price,
      fee,
      totalCost,
    };
  }

  /**
   * Execute a swap on the selected DEX
   */
  async executeSwap(
    dex: 'raydium' | 'meteora',
    order: Order
  ): Promise<string> {
    logger.info({ dex, orderId: order.id }, 'Executing swap');

    // Simulate transaction execution delay
    await this.delay(2000);

    // Generate a fake transaction hash
    const txHash = this.generateTxHash();

    logger.info(
      { dex, orderId: order.id, txHash },
      'Swap executed successfully'
    );

    return txHash;
  }

  /**
   * Select the best DEX based on quotes
   */
  selectBestDex(quotes: DexQuote[]): DexQuote {
    if (quotes.length === 0) {
      throw new Error('No quotes available');
    }

    // Select the DEX with the lowest total cost
    const bestQuote = quotes.reduce((best, current) =>
      current.totalCost < best.totalCost ? current : best
    );

    logger.info(
      { selectedDex: bestQuote.dex, totalCost: bestQuote.totalCost },
      'Best DEX selected'
    );

    return bestQuote;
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
    const chars = '0123456789abcdef';
    let hash = '';
    for (let i = 0; i < 64; i++) {
      hash += chars[Math.floor(Math.random() * chars.length)];
    }
    return hash;
  }
}
