import { Raydium } from "@raydium-io/raydium-sdk-v2";
import { Connection} from "@solana/web3.js";

const WSOL_MINT = "So11111111111111111111111111111111111111112";

export async function getPoolId(
  connection: Connection,
  tokenAddress: string
): Promise<string | undefined> {
  console.log("tokenAddress " + tokenAddress);

  let raydium: any = null;

  raydium = await Raydium.load({
    connection: connection,
    cluster: "devnet",
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "confirmed",
  });

  const data = await raydium.api.fetchPoolByMints({
    mint1: WSOL_MINT,
    mint2: tokenAddress,
  });

  const pools = data.data;

  for (const obj of pools) {
    if (obj.type === "Standard") {
      // getting the first AMM pool ID
      console.log(`AMM Pool ID: ${obj.id}`);
      return obj.id;
    }
  }

  console.warn("No Standard (cpmm) pool found for pair WSOL / " + tokenAddress);
  return undefined;
}

const connection = new Connection("https://api.devnet.solana.com/");
// const WSOL_MINT="So11111111111111111111111111111111111111112"
// const USDC_MINT="USDCoctVLVnvTXBEuP9s8hntucdJokbo17RwHuNXemT"

(async () => {

  const poolId = await getPoolId(
    connection,
    "USDCoctVLVnvTXBEuP9s8hntucdJokbo17RwHuNXemT"
  );
  console.log("Pool ID: " + poolId);
})();
