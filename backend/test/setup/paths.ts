import path from "node:path";

export const BACKEND_ROOT = path.resolve(__dirname, "../..");
export const RUNTIME_DIR = path.join(BACKEND_ROOT, "test", ".runtime");
export const RUNTIME_FILE = path.join(RUNTIME_DIR, "runtime.json");
export const SECRETS_FILE = path.join(RUNTIME_DIR, "demo-secrets.json");
export const TEST_RPC_PORT = Number(process.env.TEST_RPC_PORT ?? 8546);

export interface TestRuntimeInfo {
  databaseUrl: string;
  rpcUrl: string;
  contractAddress: string;
  deployBlock: number;
  chainId: number;
}
