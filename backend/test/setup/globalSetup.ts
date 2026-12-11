import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ContractFactory, JsonRpcProvider, Wallet } from "ethers";
import { Client } from "pg";
import { hardhatPrivateKey } from "../../src/bootstrap";
import { createChainContext } from "../../src/chain/registry";
import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/prisma";
import { runDemoSeed } from "../../prisma/demo/seedDemo";
import { BACKEND_ROOT, RUNTIME_DIR, RUNTIME_FILE, SECRETS_FILE, TEST_RPC_PORT, type TestRuntimeInfo } from "./paths";

/**
 * Môi trường integration test cô lập:
 *  - PostgreSQL: database riêng `<tên>_test` (xóa sạch + `prisma migrate deploy` mỗi lần chạy).
 *  - Blockchain: Hardhat node riêng cổng 8546 (không đụng node dev :8545 hay deployments/localhost.json),
 *    deploy HealthChainRegistry sau ERC1967 (UUPS) proxy từ artifact đã biên dịch.
 *  - Seed demo đầy đủ (giống `npm run db:seed`).
 */
const CONTRACTS_DIR = path.resolve(BACKEND_ROOT, "../contracts");
let hardhat: ChildProcess | null = null;

function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const url = new URL(
    process.env.DATABASE_URL ?? "postgresql://healthchain:healthchain_dev_password@localhost:5432/healthchain_ehr?schema=public",
  );
  url.pathname = `${url.pathname.replace(/\/$/, "")}_test`;
  return url.toString();
}

async function resetDatabase(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const dbName = url.pathname.slice(1);
  const admin = new URL(databaseUrl);
  admin.pathname = "/postgres";
  admin.search = "";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
  } finally {
    await client.end();
  }
  const db = new Client({ connectionString: url.toString().replace(/\?.*$/, "") });
  await db.connect();
  try {
    await db.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  } finally {
    await db.end();
  }
  const migrate = spawnSync("npx prisma migrate deploy", {
    cwd: BACKEND_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    shell: true,
    encoding: "utf8",
  });
  if (migrate.status !== 0) throw new Error(`prisma migrate deploy thất bại:\n${migrate.stdout}\n${migrate.stderr}`);
}

async function waitForRpc(url: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // chưa sẵn sàng
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Hardhat node không phản hồi tại ${url}`);
}

function startHardhat(): ChildProcess {
  const artifact = path.join(CONTRACTS_DIR, "artifacts/contracts/HealthChainRegistry.sol/HealthChainRegistry.json");
  if (!fs.existsSync(artifact)) {
    const compile = spawnSync("npx hardhat compile", { cwd: CONTRACTS_DIR, shell: true, encoding: "utf8" });
    if (compile.status !== 0) throw new Error(`hardhat compile thất bại:\n${compile.stderr}`);
  }
  const child = spawn(`npx hardhat node --port ${TEST_RPC_PORT}`, {
    cwd: CONTRACTS_DIR,
    shell: true,
    stdio: "ignore",
    windowsHide: true,
  });
  return child;
}

async function deployRegistry(rpcUrl: string): Promise<{ address: string; deployBlock: number }> {
  const provider = new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  const deployer = new Wallet(hardhatPrivateKey(0), provider);
  const relayer = new Wallet(hardhatPrivateKey(1));
  const impl = JSON.parse(
    fs.readFileSync(path.join(CONTRACTS_DIR, "artifacts/contracts/HealthChainRegistry.sol/HealthChainRegistry.json"), "utf8"),
  ) as { abi: []; bytecode: string };
  const proxyArtifact = JSON.parse(
    fs.readFileSync(require.resolve("@openzeppelin/contracts/build/contracts/ERC1967Proxy.json", { paths: [CONTRACTS_DIR] }), "utf8"),
  ) as { abi: []; bytecode: string };

  const implementation = await new ContractFactory(impl.abi, impl.bytecode, deployer).deploy();
  await implementation.waitForDeployment();
  const initData = implementation.interface.encodeFunctionData("initialize", [deployer.address, relayer.address]);
  const proxy = await new ContractFactory(proxyArtifact.abi, proxyArtifact.bytecode, deployer).deploy(
    await implementation.getAddress(),
    initData,
  );
  await proxy.waitForDeployment();
  const receipt = await proxy.deploymentTransaction()!.wait();
  const address = await proxy.getAddress();
  provider.destroy();
  return { address, deployBlock: receipt!.blockNumber };
}

export async function setup(): Promise<void> {
  fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  const rpcUrl = `http://127.0.0.1:${TEST_RPC_PORT}`;
  const databaseUrl = testDatabaseUrl();

  hardhat = startHardhat();
  await Promise.all([resetDatabase(databaseUrl), waitForRpc(rpcUrl)]);
  const { address, deployBlock } = await deployRegistry(rpcUrl);

  const info: TestRuntimeInfo = { databaseUrl, rpcUrl, contractAddress: address, deployBlock, chainId: 31337 };
  fs.writeFileSync(RUNTIME_FILE, JSON.stringify(info, null, 2));

  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    RPC_URL: rpcUrl,
    CONTRACT_ADDRESS: address,
    DEPLOY_BLOCK: String(deployBlock),
    CHAIN_ID: "31337",
  });
  const prisma = createPrismaClient(databaseUrl, 3);
  const chain = await createChainContext({ rpcUrl, contractAddress: address, deployBlock, expectedChainId: 31337 });
  try {
    await runDemoSeed({ prisma, chain, config, outputFile: SECRETS_FILE, log: () => undefined });
  } finally {
    chain.provider.destroy();
    await prisma.$disconnect();
  }
}

export async function teardown(): Promise<void> {
  if (!hardhat?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(hardhat.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    hardhat.kill("SIGTERM");
  }
  hardhat = null;
}
