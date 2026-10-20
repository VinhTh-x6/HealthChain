import path from "node:path";
import * as dotenv from "dotenv";
import type { HardhatUserConfig, NetworkUserConfig } from "hardhat/types";
import "@nomicfoundation/hardhat-toolbox";
import "@openzeppelin/hardhat-upgrades";

// Biến môi trường dùng chung của monorepo nằm ở thư mục gốc (`../.env`).
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY;

/** Mạng testnet chỉ được bật khi có đủ RPC URL + khóa triển khai trong `.env` (Phase 5). */
function testnet(rpcUrl: string | undefined, chainId: number): NetworkUserConfig | undefined {
  if (!rpcUrl || !DEPLOYER_PRIVATE_KEY) return undefined;
  return { url: rpcUrl, chainId, accounts: [DEPLOYER_PRIVATE_KEY] };
}

const networks: HardhatUserConfig["networks"] = {
  hardhat: { chainId: 31337 },
  localhost: { url: process.env.RPC_URL ?? "http://127.0.0.1:8545", chainId: 31337 },
};
const sepolia = testnet(process.env.SEPOLIA_RPC_URL, 11155111);
if (sepolia) networks.sepolia = sepolia;
const amoy = testnet(process.env.AMOY_RPC_URL, 80002);
if (amoy) networks.amoy = amoy;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
    },
  },
  networks,
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    offline: true,
    excludeContracts: ["HealthChainRegistryV2Mock"],
    reportPureAndViewMethods: false,
  },
  typechain: {
    outDir: "typechain-types",
    target: "ethers-v6",
  },
  mocha: {
    timeout: 300_000,
  },
};

export default config;
