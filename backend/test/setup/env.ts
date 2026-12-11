import fs from "node:fs";
import path from "node:path";
import { RUNTIME_DIR, RUNTIME_FILE, type TestRuntimeInfo } from "./paths";

/** Nạp cấu hình môi trường test (do globalSetup tạo) TRƯỚC khi file test import mã nguồn. */
const info = JSON.parse(fs.readFileSync(RUNTIME_FILE, "utf8")) as TestRuntimeInfo;
Object.assign(process.env, {
  NODE_ENV: "test",
  LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "silent",
  DATABASE_URL: info.databaseUrl,
  DATABASE_POOL_SIZE: "10",
  RPC_URL: info.rpcUrl,
  CONTRACT_ADDRESS: info.contractAddress,
  DEPLOY_BLOCK: String(info.deployBlock),
  CHAIN_ID: String(info.chainId),
  DEMO_MODE: "true",
  RUN_WORKERS: "false",
  BLOB_STORE_DIR: path.join(RUNTIME_DIR, "blobs"),
  OUTBOX_BATCH_SIZE: "50",
  OUTBOX_BATCH_MAX_WAIT_MS: "60000",
  OUTBOX_RETRY_BASE_MS: "100",
  OUTBOX_RETRY_MAX_MS: "1000",
  TX_TIMEOUT_MS: "30000",
});
