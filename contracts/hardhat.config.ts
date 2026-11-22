import path from "node:path";
import * as dotenv from "dotenv";
import type { HardhatUserConfig, NetworkUserConfig } from "hardhat/types";
import "@nomicfoundation/hardhat-toolbox";
import "@openzeppelin/hardhat-upgrades";

// Biến môi trường dùng chung của monorepo nằm ở thư mục gốc (`../.env`).
dotenv.config({ path: path.resolve(__dirname, "../.env") });

/**
 * Khóa ví triển khai testnet — CHỈ đọc từ `.env` (không bao giờ hardcode). Dùng ví testnet riêng, không chứa tài sản thật.
 * Sai định dạng → dừng ngay với thông báo rõ ràng thay vì lỗi khó hiểu lúc ký giao dịch.
 */
function deployerAccounts(): string[] {
  const raw = process.env.DEPLOYER_PRIVATE_KEY?.trim();
  if (!raw) return [];
  const key = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error("DEPLOYER_PRIVATE_KEY trong .env không hợp lệ (cần chuỗi hex 32 byte).");
  }
  return [key];
}
const accounts = deployerAccounts();

/**
 * Mạng testnet (Phase 5). RPC lấy từ `.env`, mặc định dùng RPC công khai miễn phí.
 * Khi thiếu DEPLOYER_PRIVATE_KEY, `scripts/deploy.ts` báo "Không có tài khoản triển khai".
 */
function testnet(rpcUrl: string | undefined, fallbackRpc: string, chainId: number): NetworkUserConfig {
  return { url: rpcUrl?.trim() || fallbackRpc, chainId, accounts };
}

const networks: HardhatUserConfig["networks"] = {
  hardhat: { chainId: 31337 },
  localhost: { url: process.env.RPC_URL ?? "http://127.0.0.1:8545", chainId: 31337 },
  sepolia: testnet(process.env.SEPOLIA_RPC_URL, "https://ethereum-sepolia-rpc.publicnode.com", 11155111),
  polygonAmoy: testnet(
    process.env.POLYGON_AMOY_RPC_URL ?? process.env.AMOY_RPC_URL,
    "https://rpc-amoy.polygon.technology",
    80002,
  ),
};

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
    },
  },
  networks,
  // `npx hardhat verify --network sepolia|polygonAmoy <implementation>` — Etherscan API V2 dùng 1 khóa cho mọi chain.
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY ?? "" },
  sourcify: { enabled: false },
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
