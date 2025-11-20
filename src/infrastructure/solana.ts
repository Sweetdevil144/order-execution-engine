import {
  Commitment,
  Connection,
  Finality,
  Keypair,
  PublicKey,
  SendOptions,
  Transaction,
  TransactionSignature,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { config } from "../config/env";
import { logger } from "./logger";
import { DEFAULT_COMMITMENT_LEVEL } from "../utils/constants";

export class SolanaClient {
  readonly connection: Connection;
  readonly wallet: Keypair;
  readonly commitment: Commitment;

  constructor(commitment: Commitment = DEFAULT_COMMITMENT_LEVEL as Commitment) {
    this.commitment = commitment;
    this.connection = new Connection(config.solanaConfigs.rpcUrl, {
      commitment: this.commitment,
    });

    this.wallet = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(config.solanaConfigs.walletPrivateKey))
    );

    if (
      config.solanaConfigs.cluster === "mainnet" &&
      process.env.ALLOW_MAINNET !== "yes"
    ) {
      throw new Error(
        "Refusing to run SolanaClient on mainnet without ALLOW_MAINNET=yes"
      );
    }
  }

  async sendAndConfirm(
    tx: Transaction,
    opts?: SendOptions
  ): Promise<{ txHash: string; slot: number; blockTime?: number }> {
    tx.feePayer = this.wallet.publicKey;
    tx.recentBlockhash = (
      await this.connection.getLatestBlockhash(this.commitment)
    ).blockhash;

    tx.sign(this.wallet);

    const signature: TransactionSignature = await this.connection.sendRawTransaction(
      tx.serialize(),
      opts
    );

    const confirmation = await this.connection.confirmTransaction(
      {
        signature,
        ...(await this.connection.getLatestBlockhash(this.commitment)),
      },
      this.commitment
    );

    if (confirmation.value.err) {
      logger.error(
        { err: confirmation.value.err, signature },
        "Transaction failed"
      );
      throw new Error("Transaction failed");
    }

    // GetVersionedTransactionConfig by setting the maxSupportedTransactionVersion property.
    const txInfo = await this.connection.getTransaction(signature, {
      commitment: this.commitment as Finality,
    });

    return {
      txHash: signature,
      slot: txInfo?.slot ?? 0,
      blockTime: txInfo?.blockTime ?? undefined,
    };
  }

  ensureAta(
    mint: PublicKey,
    owner: PublicKey,
    instructions: Transaction["instructions"]
  ): PublicKey {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    instructions.push(
      createAssociatedTokenAccountInstruction(
        this.wallet.publicKey,
        ata,
        owner,
        mint
      )
    );
    return ata;
  }
}

