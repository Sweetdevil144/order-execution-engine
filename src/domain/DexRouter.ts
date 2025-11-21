import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import { Raydium } from "@raydium-io/raydium-sdk-v2";
import { AmmImpl } from "@meteora-ag/dynamic-amm-sdk";
import { SolanaClient } from "../infrastructure/solana";
import { config } from "../config/env";
import { logger } from "../infrastructure/logger";
import {
  BasicOrder,
  DexQuote,
  ExecutionResult,
  RouteDecision,
} from "../types/DexRouterTypes";
import { SOL_TOKEN_DECIMALS, USDC_TOKEN_DECIMALS } from "../utils/constants";

type RaydiumContext = {
  raydium: Raydium;
  poolId: string;
};

type MeteoraContext = {
  sdk: any;
  poolPubkey: PublicKey;
};

type RaydiumRawQuote = {
  poolInfo: any;
  poolKeys: any;
  amountOut: any;
  minAmountOut: any;
  fee: any;
};

type MeteoraRawQuote = {
  minSwapOutAmount: any;
};
export interface DexRouter {
  getQuotes(order: BasicOrder): Promise<DexQuote[]>;
  executeSwap(decision: RouteDecision): Promise<ExecutionResult>;
}

export function selectBestDex(
  order: BasicOrder,
  quotes: DexQuote[]
): RouteDecision {
  if (!quotes.length) {
    throw new Error("No quotes available");
  }

  const bestQuote = quotes.reduce((best, current) =>
    current.totalCostBaseUnits < best.totalCostBaseUnits ? current : best
  );

  return {
    dex: bestQuote.dex,
    order,
    bestQuote,
    allQuotes: quotes,
  };
}

export class RealDexRouter implements DexRouter {
  private readonly solana: SolanaClient;
  private raydiumCtxPromise?: Promise<RaydiumContext>;
  private meteoraCtxPromise?: Promise<MeteoraContext>;

  constructor(solana: SolanaClient) {
    this.solana = solana;
  }

  async getQuotes(order: BasicOrder): Promise<DexQuote[]> {
    const tasks = [
      this.getRaydiumQuote(order).catch((err) => {
        logger.error({ err, order: order }, "Raydium quote failed");
        return null;
      }),
      this.getMeteoraQuote(order).catch((err) => {
        logger.error({ err, order: order }, "Meteora quote failed");
        return null;
      }),
    ];

    const [raydiumQuote, meteoraQuote] = await Promise.all(tasks);
    const quotes = [raydiumQuote, meteoraQuote].filter(
      (q): q is DexQuote => q !== null
    );

    if (!quotes.length) {
      throw new Error("No quotes available from any DEX");
    }

    return quotes;
  }

  async executeSwap(decision: RouteDecision): Promise<ExecutionResult> {
    if (decision.dex === "raydium") {
      return this.executeRaydiumSwap(decision);
    }
    return this.executeMeteoraSwap(decision);
  }

  private async getRaydiumContext(): Promise<RaydiumContext> {
    if (!this.raydiumCtxPromise) {
      this.raydiumCtxPromise = (async () => {
        const raydium = await Raydium.load({
          owner: this.solana.wallet,
          connection: this.solana.connection,
          cluster: config.solanaConfigs.cluster,
          blockhashCommitment: this.solana.commitment,
          disableFeatureCheck: true,
          disableLoadToken: true,
        });

        return {
          raydium,
          poolId: config.solanaConfigs.raydiumPoolIdSolUsdc,
        };
      })();
    }
    return this.raydiumCtxPromise;
  }

  private async getMeteoraContext(): Promise<MeteoraContext> {
    if (!this.meteoraCtxPromise) {
      this.meteoraCtxPromise = (async () => {
        const poolPubkey = new PublicKey(
          config.solanaConfigs.meteoraPoolPubkeySolUsdc
        );
        const sdk = await AmmImpl.create(
          this.solana.connection as any,
          poolPubkey as any,
          {
            cluster: config.solanaConfigs.cluster as any,
          }
        );
        return { sdk, poolPubkey };
      })();
    }
    return this.meteoraCtxPromise;
  }

  private async getRaydiumQuote(order: BasicOrder): Promise<DexQuote> {
    const ctx = await this.getRaydiumContext();

    const { tokenInMint, tokenOutMint, inDecimals } = this.mapTokens(
      order.tokenIn,
      order.tokenOut
    );

    const amountInBaseUnits = this.toBaseUnits(order.amount, inDecimals);
    const amountIn = new BN(amountInBaseUnits.toString());

    const { poolInfo, poolKeys } =
      await ctx.raydium.liquidity.getPoolInfoFromRpc({
        poolId: ctx.poolId,
      });

    const slippage = order.slippageBps / 10000;
    const compute = ctx.raydium.liquidity.computeAmountOut({
      poolInfo,
      amountIn,
      mintIn: tokenInMint,
      mintOut: tokenOutMint,
      slippage,
    });

    const amountOutBaseUnits = BigInt(compute.amountOut.toString());
    const feeAmountBaseUnits = BigInt(compute.fee.toString());
    const totalCostBaseUnits = amountInBaseUnits + feeAmountBaseUnits;

    const price =
      Number(amountOutBaseUnits) /
      (Number(amountInBaseUnits || BigInt(1)) || 1);

    return {
      dex: "raydium",
      price,
      fee: Number(feeAmountBaseUnits) / 10 ** inDecimals,
      totalCost: Number(totalCostBaseUnits) / 10 ** inDecimals,
      tokenInMint: tokenInMint.toBase58(),
      tokenOutMint: tokenOutMint.toBase58(),
      amountInBaseUnits,
      expectedOutBaseUnits: amountOutBaseUnits,
      feeAmountBaseUnits,
      totalCostBaseUnits,
      raw: {
        poolInfo,
        poolKeys,
        amountOut: compute.amountOut,
        minAmountOut: compute.minAmountOut,
        fee: compute.fee,
      } as RaydiumRawQuote,
    };
  }

  private async getMeteoraQuote(order: BasicOrder): Promise<DexQuote> {
    const ctx = await this.getMeteoraContext();

    const { tokenInMint, tokenOutMint, inDecimals } = this.mapTokens(
      order.tokenIn,
      order.tokenOut
    );

    const amountInBaseUnits = this.toBaseUnits(order.amount, inDecimals);
    const amountIn = new BN(amountInBaseUnits.toString());

    const rawSlippageBps = order.slippageBps || 100;
    const clampedSlippageBps = Math.min(
      Math.max(rawSlippageBps, 50),
      500
    );
    const slippageFraction = clampedSlippageBps / 10_000;
    const quote = ctx.sdk.getSwapQuote(
      tokenInMint as any,
      amountIn,
      slippageFraction
    );

    const amountOutBaseUnits = BigInt(quote.swapOutAmount.toString());
    const feeAmountBaseUnits = BigInt(quote.fee.toString());
    const totalCostBaseUnits = amountInBaseUnits + feeAmountBaseUnits;

    const price =
      Number(amountOutBaseUnits) /
      (Number(amountInBaseUnits || BigInt(1)) || 1);

    return {
      dex: "meteora",
      price,
      fee: Number(feeAmountBaseUnits) / 10 ** inDecimals,
      totalCost: Number(totalCostBaseUnits) / 10 ** inDecimals,
      tokenInMint: tokenInMint.toBase58(),
      tokenOutMint: tokenOutMint.toBase58(),
      amountInBaseUnits,
      expectedOutBaseUnits: amountOutBaseUnits,
      feeAmountBaseUnits,
      totalCostBaseUnits,
      raw: {
        minSwapOutAmount: quote.minSwapOutAmount,
      } as MeteoraRawQuote,
    };
  }

  private async executeRaydiumSwap(
    decision: RouteDecision
  ): Promise<ExecutionResult> {
    const ctx = await this.getRaydiumContext();
    const { order, bestQuote } = decision;

    const raw = (bestQuote.raw || {}) as Partial<RaydiumRawQuote>;
    let poolInfo = raw.poolInfo;
    let poolKeys = raw.poolKeys;
    let minAmountOut = raw.minAmountOut;

    if (!poolInfo || !poolKeys || !minAmountOut) {
      const result = await ctx.raydium.liquidity.getPoolInfoFromRpc({
        poolId: ctx.poolId,
      });
      poolInfo = result.poolInfo;
      poolKeys = result.poolKeys;

      const amountIn = new BN(bestQuote.amountInBaseUnits.toString());
      const { tokenInMint, tokenOutMint } = this.mapTokens(
        order.tokenIn,
        order.tokenOut
      );

      const compute = ctx.raydium.liquidity.computeAmountOut({
        poolInfo,
        amountIn,
        mintIn: tokenInMint,
        mintOut: tokenOutMint,
        slippage: order.slippageBps / 10000,
      });

      minAmountOut = compute.minAmountOut;
    }

    const amountIn = new BN(bestQuote.amountInBaseUnits.toString());

    const txData = await ctx.raydium.liquidity.swap({
      poolInfo,
      poolKeys,
      amountIn,
      amountOut: minAmountOut,
      inputMint: bestQuote.tokenInMint,
      fixedSide: "in",
      config: {
        associatedOnly: true,
        inputUseSolBalance: order.tokenIn === "SOL",
        outputUseSolBalance: order.tokenOut === "SOL",
      },
      txVersion: undefined,
      txTipConfig: undefined,
      computeBudgetConfig: undefined,
      feePayer: this.solana.wallet.publicKey,
    } as any);

    const { txId } = await txData.execute();

    const executedPrice =
      Number(bestQuote.expectedOutBaseUnits) /
      (Number(bestQuote.amountInBaseUnits || BigInt(1)) || 1);

    return {
      dex: "raydium",
      orderId: order.id,
      txHash: txId,
      executionPrice: executedPrice,
      amountInBaseUnits: bestQuote.amountInBaseUnits,
      amountOutBaseUnits: bestQuote.expectedOutBaseUnits,
    };
  }

  private async executeMeteoraSwap(
    decision: RouteDecision
  ): Promise<ExecutionResult> {
    const ctx = await this.getMeteoraContext();
    const { order, bestQuote } = decision;

    const { tokenInMint } = this.mapTokens(order.tokenIn, order.tokenOut);

    const baseSlippageBps = order.slippageBps || 100;
    const execSlippageBps = Math.min(
      Math.max(baseSlippageBps, 50),
      500
    );

    const minOutBaseUnits =
      (bestQuote.expectedOutBaseUnits *
        BigInt(10_000 - execSlippageBps)) / BigInt(10_000);
    const minOut = new BN(minOutBaseUnits.toString());

    const amountIn = new BN(bestQuote.amountInBaseUnits.toString());

    const tx = await ctx.sdk.swap(
      this.solana.wallet.publicKey as any,
      tokenInMint as any,
      amountIn,
      minOut
    );

    const { txHash } = await this.solana.sendAndConfirm(tx as any);

    const executedPrice =
      Number(bestQuote.expectedOutBaseUnits) /
      (Number(bestQuote.amountInBaseUnits || BigInt(1)) || 1);

    return {
      dex: "meteora",
      orderId: order.id,
      txHash,
      executionPrice: executedPrice,
      amountInBaseUnits: bestQuote.amountInBaseUnits,
      amountOutBaseUnits: bestQuote.expectedOutBaseUnits,
    };
  }

  private mapTokens(
    tokenIn: string,
    tokenOut: string
  ): {
    tokenInMint: PublicKey;
    tokenOutMint: PublicKey;
    inDecimals: number;
    outDecimals: number;
  } {
    const wsol = new PublicKey(config.solanaConfigs.wsolMint);
    const usdc = new PublicKey(config.solanaConfigs.usdcMint);

    const resolveMint = (symbol: string) => {
      if (symbol === "SOL") return wsol;
      if (symbol === "USDC") return usdc;
      return new PublicKey(symbol);
    };

    const tokenInMint = resolveMint(tokenIn);
    const tokenOutMint = resolveMint(tokenOut);

    const inDecimals =
      tokenIn === "USDC" ? USDC_TOKEN_DECIMALS : SOL_TOKEN_DECIMALS;
    const outDecimals =
      tokenOut === "USDC" ? USDC_TOKEN_DECIMALS : SOL_TOKEN_DECIMALS;

    return { tokenInMint, tokenOutMint, inDecimals, outDecimals };
  }

  private toBaseUnits(amount: number, decimals: number): bigint {
    return BigInt(Math.trunc(amount * 10 ** decimals));
  }
}
