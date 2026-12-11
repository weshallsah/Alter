import { configVariable, defineConfig } from "hardhat/config";

// Load the repo-root .env for local runs. Real environment variables win.
try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // no .env file; compiling does not need one
}

const BASE_SEPOLIA_CHAIN_ID = 84532;

export default defineConfig({
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    baseSepolia: {
      type: "http",
      chainType: "l1",
      chainId: BASE_SEPOLIA_CHAIN_ID,
      // configVariable is resolved only when this network is used, so
      // `hardhat compile` works without any keys set.
      url: configVariable("BASE_RPC_URL"),
      // Demo-only shortcut: the owner key deploys the smart wallet.
      accounts: [configVariable("OWNER_KEY")],
    },
  },
});
