import { Keypair } from "@solana/web3.js";
import secret from "/Users/abhinavpandey/.config/solana/devnet-wallet.json";

export const GetPrivateKey = (): Keypair => {
    const keypair = Keypair.fromSecretKey(new Uint8Array(secret));
    return keypair;
}