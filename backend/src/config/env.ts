import fs from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";
import { keccak256, toUtf8Bytes } from "ethers";
import { z } from "zod";

// `backend/.env` (nếu có) được ưu tiên, sau đó tới `.env` dùng chung ở gốc monorepo.
// dotenv KHÔNG ghi đè biến đã có sẵn trong process.env (test/CI đặt trước vẫn giữ nguyên).
const BACKEND_ROOT = path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(BACKEND_ROOT, ".env"), quiet: true });
dotenv.config({ path: path.join(BACKEND_ROOT, "../.env"), quiet: true });

/** Mnemonic mặc định của Hardhat — CHỈ dùng cho chain local (31337/1337) khi demo. */
export const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
export const LOCAL_CHAIN_IDS = new Set([31337, 1337]);

const boolish = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === "boolean" ? v : ["1", "true", "yes", "on"].includes(v.trim().toLowerCase())));

const intFromEnv = (def: number, min = 0) => z.coerce.number().int().min(min).default(def);
const hex32 = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, { error: "Phải là chuỗi hex 32 byte" });
const privateKey = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, { error: "Khóa bí mật phải là hex 32 byte" });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: intFromEnv(4000, 1),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),

  DATABASE_URL: z
    .string()
    .default("postgresql://healthchain:healthchain_dev_password@localhost:5432/healthchain_ehr?schema=public"),
  DATABASE_POOL_SIZE: intFromEnv(20, 1),

  JWT_SECRET: z.string().min(32).optional(),
  JWT_EXPIRES_IN: z.string().default("8h"),

  RPC_URL: z.string().default("http://127.0.0.1:8545"),
  CHAIN_ID: z.coerce.number().int().positive().optional(),
  CONTRACT_ADDRESS: z.string().optional(),
  DEPLOY_BLOCK: z.coerce.number().int().min(0).optional(),
  /** Tên tệp `contracts/deployments/<DEPLOYMENT_NETWORK>.json` khi không đặt CONTRACT_ADDRESS. */
  DEPLOYMENT_NETWORK: z.string().default("localhost"),
  RELAYER_PRIVATE_KEY: privateKey.optional(),
  /** Ví nạp gas demo cho admin/bác sĩ ký raw tx (chỉ DEMO_MODE + chain local). Tách khỏi Relayer để không tranh nonce. */
  FAUCET_PRIVATE_KEY: privateKey.optional(),
  TX_CONFIRMATIONS: intFromEnv(1, 1),
  TX_TIMEOUT_MS: intFromEnv(60_000, 1000),

  /** Khóa bí mật phía server (hex 32 byte). Bắt buộc trong production. */
  CCCD_PEPPER: hex32.optional(),
  CUSTODY_KEY: hex32.optional(),
  EMERGENCY_NODE1_KEY: hex32.optional(),
  EMERGENCY_NODE2_KEY: hex32.optional(),

  BLOB_STORE_DIR: z.string().default("./storage/blobs"),

  OUTBOX_BATCH_SIZE: intFromEnv(50, 1),
  OUTBOX_BATCH_MAX_WAIT_MS: intFromEnv(1500),
  OUTBOX_POLL_INTERVAL_MS: intFromEnv(1000, 50),
  OUTBOX_MAX_RETRIES: intFromEnv(8, 1),
  OUTBOX_RETRY_BASE_MS: intFromEnv(1000, 1),
  OUTBOX_RETRY_MAX_MS: intFromEnv(60_000, 1),
  OUTBOX_LOCK_TIMEOUT_MS: intFromEnv(120_000, 1000),
  OUTBOX_SINGLE_JOBS_PER_RUN: intFromEnv(25, 1),

  INDEXER_POLL_INTERVAL_MS: intFromEnv(2000, 50),
  INDEXER_CONFIRMATIONS: intFromEnv(0),
  INDEXER_BLOCK_RANGE: intFromEnv(2000, 1),

  /** Rate limit (cửa sổ 15 phút / IP). Mặc định 20 lần đăng nhập, 5 lần lấy mảnh lưu ký; NODE_ENV=test → không giới hạn. */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).optional(),
  CUSTODY_RATE_LIMIT_MAX: z.coerce.number().int().min(1).optional(),

  DEMO_MODE: boolish.default(false),
  RUN_WORKERS: boolish.default(true),
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  logLevel: "debug" | "info" | "warn" | "error" | "silent";
  corsOrigins: string[];
  databaseUrl: string;
  databasePoolSize: number;
  jwtSecret: string;
  jwtExpiresIn: string;
  rpcUrl: string;
  expectedChainId: number | undefined;
  contractAddress: string;
  deployBlock: number;
  relayerPrivateKey: string | undefined;
  faucetPrivateKey: string | undefined;
  txConfirmations: number;
  txTimeoutMs: number;
  secrets: {
    cccdPepper: string;
    custodyKey: string;
    emergencyNode1Key: string;
    emergencyNode2Key: string;
  };
  blobStoreDir: string;
  outbox: {
    batchSize: number;
    batchMaxWaitMs: number;
    pollIntervalMs: number;
    maxRetries: number;
    retryBaseMs: number;
    retryMaxMs: number;
    lockTimeoutMs: number;
    singleJobsPerRun: number;
  };
  indexer: { pollIntervalMs: number; confirmations: number; blockRange: number };
  /** Số lần tối đa / 15 phút / IP cho các endpoint nhạy cảm. */
  rateLimit: { loginMax: number; custodyMax: number };
  demoMode: boolean;
  runWorkers: boolean;
  warnings: string[];
}

interface DeploymentFile {
  proxy: string;
  chainId: number;
  blockNumber?: number;
}

/** Đọc `contracts/deployments/<network>.json` do `contracts/scripts/deploy.ts` sinh ra. */
export function readDeploymentFile(network: string): DeploymentFile | null {
  try {
    const pkg = require.resolve("@healthchain/contracts/package.json");
    const file = path.join(path.dirname(pkg), "deployments", `${network}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8")) as DeploymentFile;
  } catch {
    return null;
  }
}

/** Khóa dev tất định (KHÔNG an toàn) — chỉ dùng khi chưa cấu hình và không ở production. */
function devSecret(label: string): string {
  return keccak256(toUtf8Bytes(`healthchain-dev-insecure:${label}`));
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Cấu hình môi trường không hợp lệ — ${issues}`);
  }
  const env = parsed.data;
  const isProd = env.NODE_ENV === "production";
  const warnings: string[] = [];

  const requireInProd = (name: string, value: string | undefined, fallbackLabel: string): string => {
    if (value) return value.startsWith("0x") ? value : `0x${value}`;
    if (isProd) throw new Error(`Thiếu biến môi trường bắt buộc ${name} trong production.`);
    warnings.push(`${name} chưa cấu hình — dùng khóa dev tất định (KHÔNG an toàn cho production).`);
    return devSecret(fallbackLabel);
  };

  let jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    if (isProd) throw new Error("Thiếu JWT_SECRET trong production.");
    warnings.push("JWT_SECRET chưa cấu hình — dùng giá trị dev.");
    jwtSecret = devSecret("jwt");
  }

  let contractAddress = env.CONTRACT_ADDRESS;
  let deployBlock = env.DEPLOY_BLOCK;
  let expectedChainId = env.CHAIN_ID;
  if (!contractAddress) {
    const deployment = readDeploymentFile(env.DEPLOYMENT_NETWORK);
    if (!deployment) {
      throw new Error(
        `Thiếu CONTRACT_ADDRESS và không tìm thấy contracts/deployments/${env.DEPLOYMENT_NETWORK}.json — hãy deploy hợp đồng trước.`,
      );
    }
    contractAddress = deployment.proxy;
    deployBlock ??= deployment.blockNumber ?? 0;
    expectedChainId ??= deployment.chainId;
  }

  if (isProd && env.DEMO_MODE) warnings.push("DEMO_MODE=true trong production — endpoint giả lập tấn công đang BẬT!");

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    corsOrigins: env.CORS_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean),
    databaseUrl: env.DATABASE_URL,
    databasePoolSize: env.DATABASE_POOL_SIZE,
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    rpcUrl: env.RPC_URL,
    expectedChainId,
    contractAddress,
    deployBlock: deployBlock ?? 0,
    relayerPrivateKey: env.RELAYER_PRIVATE_KEY,
    faucetPrivateKey: env.FAUCET_PRIVATE_KEY,
    txConfirmations: env.TX_CONFIRMATIONS,
    txTimeoutMs: env.TX_TIMEOUT_MS,
    secrets: {
      cccdPepper: requireInProd("CCCD_PEPPER", env.CCCD_PEPPER, "cccd-pepper"),
      custodyKey: requireInProd("CUSTODY_KEY", env.CUSTODY_KEY, "custody"),
      emergencyNode1Key: requireInProd("EMERGENCY_NODE1_KEY", env.EMERGENCY_NODE1_KEY, "emergency-node-1"),
      emergencyNode2Key: requireInProd("EMERGENCY_NODE2_KEY", env.EMERGENCY_NODE2_KEY, "emergency-node-2"),
    },
    blobStoreDir: path.resolve(BACKEND_ROOT, env.BLOB_STORE_DIR),
    outbox: {
      batchSize: env.OUTBOX_BATCH_SIZE,
      batchMaxWaitMs: env.OUTBOX_BATCH_MAX_WAIT_MS,
      pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
      maxRetries: env.OUTBOX_MAX_RETRIES,
      retryBaseMs: env.OUTBOX_RETRY_BASE_MS,
      retryMaxMs: env.OUTBOX_RETRY_MAX_MS,
      lockTimeoutMs: env.OUTBOX_LOCK_TIMEOUT_MS,
      singleJobsPerRun: env.OUTBOX_SINGLE_JOBS_PER_RUN,
    },
    indexer: {
      pollIntervalMs: env.INDEXER_POLL_INTERVAL_MS,
      confirmations: env.INDEXER_CONFIRMATIONS,
      blockRange: env.INDEXER_BLOCK_RANGE,
    },
    rateLimit: {
      loginMax: env.AUTH_RATE_LIMIT_MAX ?? (env.NODE_ENV === "test" ? 10_000 : 20),
      custodyMax: env.CUSTODY_RATE_LIMIT_MAX ?? (env.NODE_ENV === "test" ? 10_000 : 5),
    },
    demoMode: env.DEMO_MODE,
    runWorkers: env.RUN_WORKERS,
    warnings,
  };
}
