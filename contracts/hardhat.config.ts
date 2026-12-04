import { configVariable, defineConfig } from "hardhat/config";

// Load the repo-root .env for local runs. Real environment variables win.
try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // no .env file; compiling does not need one
}

// Testnet only. Values come from STEP0_REPORT.md section 4c.
const HEDERA_TESTNET_CHAIN_ID = 296;

export default defineConfig({
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    hederaTestnet: {
      type: "http",
      chainType: "l1",
      chainId: HEDERA_TESTNET_CHAIN_ID,
      // configVariable is resolved only when this network is used, so
      // `hardhat compile` works without any keys set.
      url: configVariable("HEDERA_RPC_URL"),
      // Demo-only shortcut: the owner key deploys the smart wallet. Must be an ECDSA
      // key in 0x-prefixed hex for the JSON-RPC relay.
      accounts: [configVariable("OWNER_KEY")],
    },
  },
});
