import { describe, it, expect } from "@jest/globals";
import { selectBestDex } from "../src/domain/DexRouter";
import { BasicOrder, DexQuote } from "../src/types/DexRouterTypes";
import { MockDexRouter } from "../src/domain/MockDexRouter";

const baseOrder: BasicOrder = {
  id: "test-order",
  tokenIn: "SOL",
  tokenOut: "USDC",
  amount: 1,
  side: "sell",
  slippageBps: 100,
  userWallet: "wallet",
};

describe("routing logic", () => {
  it("selectBestDex picks quote with lowest totalCostBaseUnits", () => {
    const quotes: DexQuote[] = [
      {
        dex: "raydium",
        price: 100,
        fee: 0.003,
        totalCost: 1.003,
        tokenInMint: "mint-in",
        tokenOutMint: "mint-out",
        amountInBaseUnits: BigInt(1_000_000_000),
        expectedOutBaseUnits: BigInt(100_000_000),
        feeAmountBaseUnits: BigInt(3_000_000),
        totalCostBaseUnits: BigInt(1_003_000_000),
        raw: null,
      },
      {
        dex: "meteora",
        price: 100.5,
        fee: 0.002,
        totalCost: 1.002,
        tokenInMint: "mint-in",
        tokenOutMint: "mint-out",
        amountInBaseUnits: BigInt(1_000_000_000),
        expectedOutBaseUnits: BigInt(100_500_000),
        feeAmountBaseUnits: BigInt(2_000_000),
        totalCostBaseUnits: BigInt(1_002_000_000),
        raw: null,
      },
    ];

    const decision = selectBestDex(baseOrder, quotes);
    expect(decision.dex).toBe("meteora");
    expect(decision.bestQuote).toBe(quotes[1]);
  });

  it("selectBestDex throws when no quotes", () => {
    expect(() => selectBestDex(baseOrder, [])).toThrow("No quotes available");
  });

  it("MockDexRouter returns quotes for both dexes", async () => {
    const router = new MockDexRouter();
    const quotes = await router.getQuotes(baseOrder);
    const dexes = quotes.map((q) => q.dex).sort();
    expect(dexes).toEqual(["meteora", "raydium"]);
  });

  it("MockDexRouter.executeSwap uses decision and returns txHash", async () => {
    const router = new MockDexRouter();
    const quotes = await router.getQuotes(baseOrder);
    const decision = selectBestDex(baseOrder, quotes);
    const execution = await router.executeSwap(decision);
    expect(execution.orderId).toBe(baseOrder.id);
    expect(execution.txHash).toHaveLength(64);
    expect(execution.amountInBaseUnits).toBe(decision.bestQuote.amountInBaseUnits);
  });
});


