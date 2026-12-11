/**
 * Benchmark độ trễ khi tải đồng thời (Outbox Worker + Merkle Batch).
 *
 * Đo cho từng mức đồng thời (mặc định 50 và 100 request cùng lúc):
 *  - HTTP `POST /api/records` (tạo hồ sơ đã mã hóa → 202 PENDING_ANCHOR): p50 / p95 / p99.
 *  - Thời gian từ lúc gửi request tới khi hồ sơ được neo on-chain (ANCHORED qua Outbox Worker): p50 / p95.
 *  - HTTP `GET /api/records/:id` (bác sĩ xem — có kiểm tra `isActiveDoctor`/`hasAccess` on-chain): p50 / p95 / p99.
 *  - Số Merkle Batch, số giao dịch, gas trung bình mỗi hồ sơ.
 *
 * Cách chạy (cần PostgreSQL + Hardhat node `:8545` + đã `npm run db:seed`):
 *   npm run bench:concurrency --workspace=backend
 *   BENCH_LEVELS=20,50,100 npm run bench:concurrency --workspace=backend
 *   BASE_URL=http://localhost:4000 npm run bench:concurrency --workspace=backend   # đo server đang chạy sẵn
 *
 * Hồ sơ được tạo cho một BỆNH NHÂN TẠM (đăng ký qua API ở đầu phiên) để không làm bẩn dữ liệu demo của
 * bệnh nhân Nguyễn Văn Nam; cuối phiên script xóa bệnh nhân tạm cùng hồ sơ/khóa/job/nhật ký trong DB
 * (đặt BENCH_KEEP=true để giữ lại). Dữ liệu on-chain (Merkle root, nhật ký truy cập theo DID ngẫu nhiên) không chứa PHI.
 *
 * Mặc định script tự chạy API + Outbox Worker trong cùng tiến trình. Nếu một server khác đang giữ quyền leader
 * của Outbox Worker thì worker đó sẽ neo hồ sơ — kết quả vẫn hợp lệ. Payload được mã hóa TRƯỚC khi đo
 * (mã hóa là việc của client), nên số liệu phản ánh đúng phía backend.
 */
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Wallet, hexlify, randomBytes as ethersRandomBytes } from "ethers";
import { Category } from "@healthchain/shared/constants";
import { computePatientDidHash, splitSecretEncoded } from "@healthchain/shared/crypto";
import { createApp } from "../src/app";
import { createRuntime } from "../src/bootstrap";
import { loadConfig } from "../src/config/env";
import { setLogLevel } from "../src/lib/logger";
import { createOutboxWorker } from "../src/workers/factory";
import type { OutboxWorker } from "../src/workers/outboxWorker";
import type { PrismaClient } from "../src/generated/prisma/client";
import {
  createKeyBundle,
  encryptFhirRecord,
  generateRsaKeyPair,
  openKeyBundle,
  randomBytes,
  unwrapMasterKeyWithPassword,
  wrapShareWithPassword,
  type EncryptedRecord,
} from "../prisma/demo/clientCrypto";
import { sampleLabReport } from "../prisma/demo/sampleRecords";
import type { DemoSecrets } from "../prisma/demo/seedDemo";
import type { KeyBundle } from "../src/services/schemas";

const BACKEND_ROOT = path.resolve(__dirname, "..");
const SECRETS_FILE = path.join(BACKEND_ROOT, "prisma/demo-output/demo-secrets.json");
const RESULTS_DIR = path.join(BACKEND_ROOT, "bench/results");
const LEVELS = (process.env.BENCH_LEVELS ?? "50,100")
  .split(",")
  .map((s) => Number.parseInt(s.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);
const ANCHOR_TIMEOUT_MS = Number(process.env.BENCH_ANCHOR_TIMEOUT_MS ?? 180_000);
const WARMUP = 5;

interface Timed<T> {
  ms: number;
  status: number;
  body: T;
}

interface LevelResult {
  concurrency: number;
  create: Stats & { errors: number; wallMs: number; throughputRps: number };
  anchor: Stats & { anchored: number; batches: number; transactions: number; avgRecordsPerBatch: number; gasPerRecord: number | null };
  view: Stats & { errors: number; wallMs: number; throughputRps: number };
}

interface Stats {
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted[sorted.length - 1] ?? Number.NaN),
    mean: round(sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length)),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  if (!fs.existsSync(SECRETS_FILE)) {
    throw new Error(`Không thấy ${SECRETS_FILE} — hãy chạy "npm run db:seed --workspace=backend" trước.`);
  }
  const secrets = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")) as DemoSecrets;
  const config = loadConfig();
  const runtime = await createRuntime(config);
  setLogLevel(process.env.LOG_LEVEL === "debug" ? "debug" : "error");
  const { prisma, chain } = runtime.ctx;

  let server: Server | null = null;
  let worker: OutboxWorker | null = null;
  let baseUrl = process.env.BASE_URL?.replace(/\/$/, "");
  if (!baseUrl) {
    const app = createApp(runtime.ctx);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    worker = createOutboxWorker(runtime);
    // Không await: nếu đã có worker leader khác, worker này chờ ở nền và worker kia sẽ neo hồ sơ.
    void worker.start();
  }

  const call = async <T>(method: "GET" | "POST", url: string, token: string | null, body?: unknown): Promise<Timed<T>> => {
    const started = performance.now();
    const res = await fetch(`${baseUrl}${url}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const ms = performance.now() - started;
    return { ms, status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };

  let benchPatient: { id: string; did: string } | null = null;

  try {
    // --- Đăng nhập bác sĩ A & mở khóa trên "thiết bị" (không tính vào số đo) ---
    const doctorSecret = secrets.users.doctorA!;
    const login = await call<{ token: string }>("POST", "/api/auth/login", null, { email: doctorSecret.email, password: secrets.password });
    if (login.status !== 200) throw new Error(`Đăng nhập bác sĩ thất bại (${login.status})`);
    const token = login.body.token;
    const me = await call<{ user: { rsaPublicKey: string; encryptedKeyBundle: KeyBundle } }>("GET", "/api/auth/me", token);
    const masterKey = await unwrapMasterKeyWithPassword(me.body.user.encryptedKeyBundle, secrets.password);
    const keys = await openKeyBundle(me.body.user.encryptedKeyBundle, masterKey);
    const doctorWallet = new Wallet(keys.ecdsaPrivateKey);
    const facilityKey = await call<{ publicKey: string | null }>("GET", "/api/facilities/key", token);
    if (!facilityKey.body.publicKey) throw new Error("Bệnh viện A chưa có khóa lưu trữ hồ sơ — hãy seed lại dữ liệu demo.");
    const facilityPublicKey = facilityKey.body.publicKey;
    // --- Bệnh nhân tạm: khóa sinh "trên thiết bị", đăng ký qua API như bệnh nhân thật ---
    const runTag = Date.now().toString(36);
    const patientWallet = Wallet.createRandom();
    const patientRsa = await generateRsaKeyPair();
    const cccd = `0${Array.from({ length: 11 }, () => Math.floor(Math.random() * 10)).join("")}`;
    const did = computePatientDidHash(cccd, hexlify(ethersRandomBytes(32))).toLowerCase();
    const patientPassword = `Bench-${runTag}-${hexlify(ethersRandomBytes(4))}`;
    const patientMasterKey = randomBytes(32);
    const registered = await call<{ user?: { id: string }; error?: unknown }>("POST", "/api/auth/register", null, {
      email: `bench-${runTag}@benchmark.healthchain.local`,
      password: patientPassword,
      fullName: "Bệnh nhân Benchmark (tạm)",
      cccd,
      patientDidHash: did,
      walletAddress: patientWallet.address,
      rsaPublicKey: patientRsa.publicKey,
      encryptedKeyBundle: {
        ...(await createKeyBundle(patientMasterKey, {
          rsaPrivateKeyPkcs8: patientRsa.privateKey,
          ecdsaPrivateKey: patientWallet.privateKey,
        })),
        // Bệnh nhân bắt buộc có Share 2 bọc mật khẩu (không bọc nguyên Master Key).
        passwordShare: await wrapShareWithPassword(splitSecretEncoded(patientMasterKey)[1]!, patientPassword),
      },
    });
    if (registered.status !== 201 || !registered.body.user) {
      throw new Error(`Đăng ký bệnh nhân tạm thất bại (${registered.status}): ${JSON.stringify(registered.body)}`);
    }
    benchPatient = { id: registered.body.user.id, did };
    const patient = { id: benchPatient.id, rsaPublicKey: patientRsa.publicKey };

    let seq = 0;
    const prepare = async (n: number): Promise<EncryptedRecord[]> =>
      Promise.all(
        Array.from({ length: n }, () =>
          encryptFhirRecord({
            resource: sampleLabReport(`bench-${runTag}-${seq++}`, did, new Date().toISOString(), 4 + Math.random() * 4),
            patientPublicKey: patient.rsaPublicKey,
            creatorPublicKey: me.body.user.rsaPublicKey,
            facilityPublicKey,
            doctor: doctorWallet,
          }),
        ),
      );
    const createBody = (enc: EncryptedRecord) => ({
      patientId: patient.id,
      categoryBitmask: Category.LAB_RESULT,
      fhirResourceType: "DiagnosticReport",
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      dataHash: enc.dataHash,
      doctorSignature: enc.doctorSignature,
      wrappedDekForPatient: enc.wrappedDekForPatient,
      wrappedDekForCreator: enc.wrappedDekForCreator,
      wrappedDekForFacility: enc.wrappedDekForFacility,
    });

    const waitForOutboxIdle = async () => {
      const deadline = Date.now() + ANCHOR_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const pending = await prisma.outboxJob.count({ where: { status: { in: ["PENDING", "PROCESSING"] } } });
        if (pending === 0) return;
        await sleep(200);
      }
      console.warn("⚠ Hàng đợi Outbox chưa trống sau thời gian chờ — tiếp tục đo.");
    };

    const waitForAnchors = async (ids: string[]) => {
      const deadline = Date.now() + ANCHOR_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const remaining = await prisma.healthRecord.count({ where: { id: { in: ids }, anchorStatus: { not: "ANCHORED" } } });
        if (remaining === 0) return;
        await sleep(100);
      }
    };

    // --- Khởi động nóng (JIT, pool kết nối DB/RPC) ---
    process.stdout.write("Khởi động nóng...");
    const warm = await Promise.all((await prepare(WARMUP)).map((e) => call<{ record: { id: string } }>("POST", "/api/records", token, createBody(e))));
    await Promise.all(warm.map((w) => call("GET", `/api/records/${w.body.record.id}`, token)));
    await waitForAnchors(warm.map((w) => w.body.record.id));
    await waitForOutboxIdle();
    console.log(" xong.\n");

    const results: LevelResult[] = [];
    for (const n of LEVELS) {
      process.stdout.write(`▶ ${n} request đồng thời: mã hóa payload phía client...`);
      const payloads = await prepare(n);
      process.stdout.write(" gửi tạo hồ sơ...");

      // 1) Tạo hồ sơ đồng thời.
      const createWallStart = performance.now();
      const sentAt = new Map<string, number>();
      const creates = await Promise.all(
        payloads.map(async (enc) => {
          const startedAt = Date.now();
          const r = await call<{ record?: { id: string } }>("POST", "/api/records", token, createBody(enc));
          if (r.body?.record?.id) sentAt.set(r.body.record.id, startedAt);
          return r;
        }),
      );
      const createWallMs = performance.now() - createWallStart;
      const ids = [...sentAt.keys()];
      const createErrors = creates.filter((c) => c.status !== 202).length;

      // 2) Chờ Outbox Worker neo toàn bộ.
      process.stdout.write(" chờ neo on-chain...");
      await waitForAnchors(ids);
      const anchoredRows = await prisma.healthRecord.findMany({
        where: { id: { in: ids }, anchorStatus: "ANCHORED" },
        select: { id: true, merkleBatchId: true },
      });
      const batchIds = [...new Set(anchoredRows.map((r) => r.merkleBatchId).filter((b): b is bigint => b !== null))];
      const batches = await prisma.merkleBatch.findMany({ where: { id: { in: batchIds } } });
      const batchTime = new Map(batches.map((b) => [b.id, b.anchoredAt?.getTime() ?? Number.NaN]));
      const anchorLatencies = anchoredRows.map((r) => (batchTime.get(r.merkleBatchId!) ?? Number.NaN) - sentAt.get(r.id)!).filter(Number.isFinite);
      const txHashes = [...new Set(batches.map((b) => b.txHash).filter((h): h is string => !!h))];
      let gasTotal = 0n;
      for (const hash of txHashes) {
        const receipt = await chain.provider.getTransactionReceipt(hash);
        if (receipt) gasTotal += receipt.gasUsed;
      }

      // 3) Bác sĩ xem hồ sơ đồng thời (kiểm tra quyền on-chain + ghi nhật ký truy cập).
      process.stdout.write(" đo lượt xem...");
      const viewWallStart = performance.now();
      const views = await Promise.all(ids.map((id) => call("GET", `/api/records/${id}`, token)));
      const viewWallMs = performance.now() - viewWallStart;
      const viewErrors = views.filter((v) => v.status !== 200).length;
      console.log(" xong.");

      results.push({
        concurrency: n,
        create: {
          ...stats(creates.map((c) => c.ms)),
          errors: createErrors,
          wallMs: Math.round(createWallMs),
          throughputRps: Math.round((n / createWallMs) * 1000 * 10) / 10,
        },
        anchor: {
          ...stats(anchorLatencies),
          anchored: anchoredRows.length,
          batches: batches.length,
          transactions: txHashes.length,
          avgRecordsPerBatch: Math.round((anchoredRows.length / Math.max(1, batches.length)) * 10) / 10,
          gasPerRecord: anchoredRows.length > 0 && txHashes.length > 0 ? Number(gasTotal / BigInt(anchoredRows.length)) : null,
        },
        view: {
          ...stats(views.map((v) => v.ms)),
          errors: viewErrors,
          wallMs: Math.round(viewWallMs),
          throughputRps: Math.round((n / viewWallMs) * 1000 * 10) / 10,
        },
      });

      // Để các job LOG_ACCESS của lượt xem chạy xong, tránh ảnh hưởng mức đồng thời tiếp theo.
      await waitForOutboxIdle();
    }

    // --- Báo cáo ---
    console.log("\nKết quả (ms):");
    console.table(
      results.flatMap((r) => [
        { "Đồng thời": r.concurrency, "Thao tác": "POST /api/records (202)", p50: r.create.p50, p95: r.create.p95, p99: r.create.p99, max: r.create.max, "Lỗi": r.create.errors, "req/s": r.create.throughputRps },
        { "Đồng thời": r.concurrency, "Thao tác": "Tạo → ANCHORED on-chain", p50: r.anchor.p50, p95: r.anchor.p95, p99: r.anchor.p99, max: r.anchor.max, "Lỗi": r.concurrency - r.anchor.anchored, "req/s": "" },
        { "Đồng thời": r.concurrency, "Thao tác": "GET /api/records/:id", p50: r.view.p50, p95: r.view.p95, p99: r.view.p99, max: r.view.max, "Lỗi": r.view.errors, "req/s": r.view.throughputRps },
      ]),
    );
    console.table(
      results.map((r) => ({
        "Đồng thời": r.concurrency,
        "Merkle Batch": r.anchor.batches,
        "Giao dịch": r.anchor.transactions,
        "Hồ sơ/lô": r.anchor.avgRecordsPerBatch,
        "Gas/hồ sơ": r.anchor.gasPerRecord ?? "-",
      })),
    );

    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const file = path.join(RESULTS_DIR, `concurrency-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          baseUrl: process.env.BASE_URL ?? "in-process",
          chainId: Number(chain.chainId),
          outbox: { batchSize: config.outbox.batchSize, batchMaxWaitMs: config.outbox.batchMaxWaitMs, pollIntervalMs: config.outbox.pollIntervalMs },
          databasePoolSize: config.databasePoolSize,
          results,
        },
        null,
        2,
      ),
    );
    console.log(`\nĐã ghi ${path.relative(process.cwd(), file)}`);
    if (results.some((r) => r.create.errors > 0 || r.view.errors > 0 || r.anchor.anchored < r.concurrency)) process.exitCode = 1;
  } finally {
    await worker?.stop();
    if (benchPatient && process.env.BENCH_KEEP !== "true") {
      await cleanup(runtime.ctx.prisma, benchPatient).catch((e: unknown) =>
        console.warn("⚠ Dọn dữ liệu benchmark thất bại:", e instanceof Error ? e.message : e),
      );
    }
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await runtime.shutdown();
  }
}

/** Xóa bệnh nhân tạm + hồ sơ (wrapped key xóa theo cascade), job Outbox và nhật ký liên quan. */
async function cleanup(prisma: PrismaClient, patient: { id: string; did: string }): Promise<void> {
  const records = await prisma.healthRecord.findMany({ where: { patientId: patient.id }, select: { id: true } });
  const ids = records.map((r) => r.id);
  await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM outbox_jobs WHERE payload->>'recordId' = ANY(${ids}::text[]) OR payload->>'userId' = ${patient.id}`,
    prisma.auditLog.deleteMany({ where: { patientDidHash: { equals: patient.did, mode: "insensitive" } } }),
    prisma.healthRecord.deleteMany({ where: { patientId: patient.id } }),
    prisma.user.delete({ where: { id: patient.id } }),
  ]);
  console.log(`Đã dọn ${ids.length} hồ sơ benchmark và bệnh nhân tạm.`);
}

main().catch((error: unknown) => {
  console.error("Benchmark thất bại:", error instanceof Error ? error.message : error);
  process.exit(1);
});
