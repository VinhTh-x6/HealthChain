#!/usr/bin/env node
/**
 * HealthChain EHR — khởi động TOÀN BỘ stack demo cục bộ bằng 1 lệnh (chạy tốt trên Windows PowerShell).
 *
 *   npm run demo            # next dev (sửa code nóng)
 *   npm run demo:prod       # next build + next start (ổn định, dùng khi trình bày / chạy E2E)
 *
 * Trình tự:
 *   1. PostgreSQL 16 (docker compose) → chờ healthcheck
 *   2. Hardhat node :8545 (in-memory)
 *   3. Deploy HealthChainRegistry (UUPS) → contracts/deployments/localhost.json
 *   4. Reset DB (drop schema + prisma migrate deploy), xóa blob store, seed tài khoản demo
 *   5. Backend API :4000 (DEMO_MODE, Outbox Worker + Event Indexer cùng tiến trình)
 *   6. Frontend Next.js :3000
 * Ctrl+C dừng và dọn toàn bộ tiến trình con.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND = path.join(ROOT, "backend");
const CONTRACTS = path.join(ROOT, "contracts");
const FRONTEND = path.join(ROOT, "frontend");
const IS_WIN = process.platform === "win32";

const args = new Set(process.argv.slice(2));
const PROD = args.has("--prod");
const NO_FRONTEND = args.has("--no-frontend");

const PORTS = { postgres: 5432, chain: 8545, backend: 4000, frontend: 3000 };
const RPC_URL = `http://127.0.0.1:${PORTS.chain}`;
const API_URL = `http://localhost:${PORTS.backend}/api`;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://healthchain:healthchain_dev_password@localhost:5432/healthchain_ehr?schema=public";

const COLORS = { stack: 36, chain: 33, backend: 35, frontend: 34, docker: 32 };
const children = [];
let shuttingDown = false;

function log(tag, msg) {
  const color = COLORS[tag] ?? 37;
  for (const line of String(msg).split(/\r?\n/)) {
    if (line.trim()) process.stdout.write(`\x1b[${color}m[${tag.padEnd(8)}]\x1b[0m ${line}\n`);
  }
}

function fail(msg) {
  log("stack", `\x1b[31m✖ ${msg}\x1b[0m`);
  shutdown(1);
}

/** Chạy lệnh đồng bộ, ném lỗi kèm log nếu thất bại. */
function run(tag, command, cwd, env = {}) {
  log(tag, `$ ${command}`);
  const res = spawnSync(command, { cwd, shell: true, encoding: "utf8", env: { ...process.env, ...env } });
  if (res.status !== 0) {
    log(tag, res.stdout ?? "");
    log(tag, res.stderr ?? "");
    throw new Error(`Lệnh thất bại (${res.status}): ${command}`);
  }
  return res.stdout ?? "";
}

/** Tiến trình chạy nền, log có tiền tố. */
function start(tag, command, cwd, env = {}) {
  log(tag, `$ ${command}`);
  const child = spawn(command, { cwd, shell: true, env: { ...process.env, ...env }, windowsHide: true });
  child.stdout.on("data", (d) => log(tag, d));
  child.stderr.on("data", (d) => log(tag, d));
  child.on("exit", (code) => {
    if (!shuttingDown) fail(`Tiến trình "${tag}" đã dừng bất ngờ (mã ${code}).`);
  });
  children.push(child);
  return child;
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (IS_WIN) spawnSync(`taskkill /pid ${child.pid} /T /F`, { shell: true, stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("stack", "Đang dừng các tiến trình...");
  for (const child of children.reverse()) killTree(child);
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function waitFor(label, check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return;
    try {
      if (await check()) return;
    } catch {
      // chưa sẵn sàng
    }
    await sleep(750);
  }
  throw new Error(`Hết thời gian chờ ${label}.`);
}

async function rpcReady() {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  });
  return res.ok;
}

async function chainIdIs31337() {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  });
  const body = await res.json();
  return body.result === "0x7a69";
}

/** Số giây block mới nhất đi trước (+) / sau (−) đồng hồ máy. */
async function chainClockDrift() {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] }),
  });
  const { result } = await res.json();
  return Number.parseInt(result.timestamp, 16) - Date.now() / 1000;
}

async function resetDatabase() {
  const require = createRequire(path.join(BACKEND, "package.json"));
  const { Client } = require("pg");
  const client = new Client({ connectionString: DATABASE_URL.replace(/\?.*$/, "") });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  } finally {
    await client.end();
  }
  run("stack", "npx prisma migrate deploy", BACKEND, { DATABASE_URL });
  fs.rmSync(path.join(BACKEND, "storage"), { recursive: true, force: true });
  fs.rmSync(path.join(BACKEND, "prisma", "demo-output", "demo-secrets.json"), { force: true });
}

async function main() {
  log("stack", `HealthChain EHR — khởi động stack demo (${PROD ? "production build" : "dev"})`);

  // 0. Cổng phải trống (trừ PostgreSQL có thể đang chạy sẵn từ docker compose).
  let reuseChain = false;
  if (await portInUse(PORTS.chain)) {
    // Node Hardhat đang chạy sẵn → dùng lại (deploy proxy mới nên trạng thái hợp đồng vẫn sạch).
    reuseChain = await chainIdIs31337().catch(() => false);
    if (!reuseChain) throw new Error(`Cổng ${PORTS.chain} đang bị chiếm bởi tiến trình không phải Hardhat node (chainId 31337).`);
  }
  for (const [name, port] of Object.entries(PORTS)) {
    if (name === "postgres" || name === "chain" || (name === "frontend" && NO_FRONTEND)) continue;
    if (await portInUse(port)) {
      throw new Error(
        `Cổng ${port} (${name}) đang bị chiếm. Trên PowerShell: Get-NetTCPConnection -LocalPort ${port} | Select OwningProcess, rồi Stop-Process -Id <PID>.`,
      );
    }
  }

  // 1. PostgreSQL
  const docker = spawnSync("docker info", { shell: true, stdio: "ignore" });
  if (docker.status !== 0) throw new Error("Docker chưa chạy — hãy mở Docker Desktop rồi thử lại.");
  run("docker", "docker compose up -d --wait", ROOT);
  log("docker", "PostgreSQL 16 sẵn sàng.");

  // 2. Hardhat node
  if (!fs.existsSync(path.join(CONTRACTS, "artifacts", "contracts", "HealthChainRegistry.sol"))) {
    run("chain", "npx hardhat compile", CONTRACTS);
  }
  if (reuseChain) {
    log("chain", `Dùng lại Hardhat node đang chạy tại ${RPC_URL} (sẽ deploy hợp đồng mới).`);
    const drift = await chainClockDrift().catch(() => 0);
    if (Math.abs(drift) > 120) {
      log(
        "chain",
        `[33m⚠ Đồng hồ node lệch ${Math.round(drift / 60)} phút so với thời gian thực (do test tua thời gian trước đó). ` +
          "Nên dừng node cũ để script tự khởi động node mới.[0m",
      );
    }
  } else {
    const chainProc = start("chain", `npx hardhat node --port ${PORTS.chain}`, CONTRACTS);
    chainProc.stdout.removeAllListeners("data");
    chainProc.stdout.on("data", (d) => {
      // Node Hardhat in rất nhiều dòng — chỉ giữ dòng khởi động & lỗi.
      const text = String(d);
      if (/Started HTTP|Error|error/.test(text)) log("chain", text);
    });
    await waitFor("Hardhat node", rpcReady, 90_000);
    log("chain", `Hardhat node chạy tại ${RPC_URL} (chainId 31337).`);
  }

  // 3. Deploy
  log("chain", run("chain", "npm run deploy:local", CONTRACTS, { RPC_URL }));

  // 4. DB + seed
  await resetDatabase();
  const seedOut = run("backend", "npm run db:seed", BACKEND, { DATABASE_URL, RPC_URL });
  log("backend", seedOut);

  // 5. Backend + workers
  const backendEnv = {
    DATABASE_URL,
    RPC_URL,
    PORT: String(PORTS.backend),
    CORS_ORIGIN: `http://localhost:${PORTS.frontend},http://127.0.0.1:${PORTS.frontend}`,
    DEMO_MODE: "true",
    RUN_WORKERS: "true",
    AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX ?? "500",
    CUSTODY_RATE_LIMIT_MAX: process.env.CUSTODY_RATE_LIMIT_MAX ?? "100",
  };
  start("backend", PROD ? "npm run build && npm run start" : "npm run dev", BACKEND, backendEnv);
  await waitFor("Backend API", async () => (await fetch(`${API_URL}/health`)).ok, 180_000);
  log("backend", `Backend API sẵn sàng tại ${API_URL} (Outbox Worker + Event Indexer đang chạy).`);

  // 6. Frontend
  if (!NO_FRONTEND) {
    const feEnv = { NEXT_PUBLIC_API_URL: API_URL, NEXT_PUBLIC_DEMO_MODE: "true", NEXT_PUBLIC_DEMO_PASSWORD: "Demo@2026", PORT: String(PORTS.frontend) };
    if (PROD) run("frontend", "npm run build", FRONTEND, feEnv);
    start("frontend", PROD ? `npx next start -p ${PORTS.frontend}` : `npx next dev -p ${PORTS.frontend}`, FRONTEND, feEnv);
    await waitFor("Frontend", async () => (await fetch(`http://localhost:${PORTS.frontend}/login`)).ok, 240_000);
  }

  const line = "─".repeat(72);
  log(
    "stack",
    [
      line,
      "✔ HealthChain EHR đã sẵn sàng",
      `  Giao diện  : http://localhost:${PORTS.frontend}`,
      `  API        : ${API_URL}`,
      `  Blockchain : ${RPC_URL}`,
      "  Mật khẩu chung các tài khoản demo: Demo@2026",
      "    Sở Y tế        admin@soyte.healthchain.demo",
      "    Quản lý BV     qtv.bva@healthchain.demo (A), qtv.bvb@healthchain.demo (B)",
      "    BS Bệnh viện A bs.tuan@bva.healthchain.demo",
      "    BS Bệnh viện B bs.minh@bvb.healthchain.demo (B1), bs.ha@bvb.healthchain.demo (B2, trực lãnh đạo)",
      "    Bệnh nhân      nam.nguyen@healthchain.demo",
      "  Mã QR khôi phục mẫu của bệnh nhân: backend/prisma/demo-output/demo-secrets.json",
      "  Nhấn Ctrl+C để dừng toàn bộ.",
      line,
    ].join("\n"),
  );
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
