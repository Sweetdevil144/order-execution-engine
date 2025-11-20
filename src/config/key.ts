import { Keypair } from "@solana/web3.js";
import { config } from "./env";

export const GetPrivateKey = (): Keypair => {
  const keypair = Keypair.fromSecretKey(
    Uint8Array.from(
      Uint8Array.from(JSON.parse(config.solanaConfigs.walletPrivateKey))
    )
  );
  return keypair;
};
