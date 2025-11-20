import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import {
  DEVNET_PROGRAM_ID,
  FEE_DESTINATION_ID,
  MARKET_STATE_LAYOUT_V3,
  Raydium,
} from "@raydium-io/raydium-sdk-v2";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SolanaClient } from "../infrastructure/solana";
import { config } from "../config/env";

export async function createAmmPool(): Promise<void> {
  const solana = new SolanaClient();

  const raydium = await Raydium.load({
    owner: solana.wallet,
    connection: solana.connection,
    cluster: config.solanaConfigs.cluster as any,
    blockhashCommitment: solana.commitment,
  });

  const marketIdStr = process.argv[2] ?? process.env.RAYDIUM_MARKET_ID;
  if (!marketIdStr) {
    throw new Error(
      "Missing OpenBook market id. Pass it as argv[2] or set RAYDIUM_MARKET_ID in env."
    );
  }

  const marketId = new PublicKey(marketIdStr);
  const marketInfo = await solana.connection.getAccountInfo(marketId);
  if (!marketInfo?.data) {
    throw new Error(`Market account not found: ${marketId.toBase58()}`);
  }

  const { baseMint, quoteMint } = MARKET_STATE_LAYOUT_V3.decode(marketInfo.data);

  const baseMintPk = new PublicKey(baseMint);
  const quoteMintPk = new PublicKey(quoteMint);

  const baseMintInfo = await raydium.token.getTokenInfo(baseMintPk);
  const quoteMintInfo = await raydium.token.getTokenInfo(quoteMintPk);

  if (
    baseMintInfo.programId !== TOKEN_PROGRAM_ID.toBase58() ||
    quoteMintInfo.programId !== TOKEN_PROGRAM_ID.toBase58()
  ) {
    throw new Error(
      "AMM V4 pools with OpenBook market only support classic SPL (TOKEN_PROGRAM_ID) mints. For token-2022 use cpmm instead."
    );
  }

  // Choose reasonable initial liquidity. Adjust as needed.
  const baseAmount = new BN(4).mul(
    new BN(10).pow(new BN(baseMintInfo.decimals))
  );
  const quoteAmount = new BN(4).mul(
    new BN(10).pow(new BN(quoteMintInfo.decimals))
  );

  if (
    baseAmount
      .mul(quoteAmount)
      .lte(
        new BN(1)
          .mul(new BN(10).pow(new BN(baseMintInfo.decimals)))
          .pow(new BN(2))
      )
  ) {
    throw new Error(
      "Initial liquidity too low, try adding more baseAmount/quoteAmount"
    );
  }

  const { execute, extInfo } = await raydium.liquidity.createPoolV4({
    // Use devnet AMM V4 and OpenBook program IDs explicitly
    programId: DEVNET_PROGRAM_ID.AMM_V4,
    marketInfo: {
      marketId,
      programId: DEVNET_PROGRAM_ID.OPEN_BOOK_PROGRAM,
    },
    baseMintInfo: {
      mint: baseMintPk,
      decimals: baseMintInfo.decimals,
    },
    quoteMintInfo: {
      mint: quoteMintPk,
      decimals: quoteMintInfo.decimals,
    },
    baseAmount,
    quoteAmount,
    // unit: seconds
    startTime: new BN(0),
    ownerInfo: {
      useSOLBalance: true,
    },
    associatedOnly: false,
    // let SDK choose tx version by default
    txVersion: undefined,
    feeDestinationId: DEVNET_PROGRAM_ID.FEE_DESTINATION_ID ?? FEE_DESTINATION_ID,
  });

  const { txId } = await execute({ sendAndConfirm: true });

  const poolKeys = Object.keys(extInfo.address).reduce(
    (acc, cur) => ({
      ...acc,
      [cur]: (
        extInfo.address[
          cur as keyof typeof extInfo.address
        ] as PublicKey
      ).toBase58(),
    }),
    {} as Record<string, string>
  );

  console.log("AMM V4 pool created!");
  console.log("  txId:", txId);
  console.log("  poolKeys:", poolKeys);
}

if (require.main === module) {
  createAmmPool()
    .then(() => {
      // eslint-disable-next-line no-process-exit
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      // eslint-disable-next-line no-process-exit
      process.exit(1);
    });
}


// npx ts-node src/scripts/createPool.ts DRaya7Kj3aMWQSy19kSjvmuwq9docCHofyP9kanQGaav
