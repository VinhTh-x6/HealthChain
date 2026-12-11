/**
 * Crypto Overhead Benchmark (Kịch bản 5).
 *
 * Đo thời gian (ms) của chuỗi mã hóa phía client theo kích thước hồ sơ 10KB / 100KB / 1MB:
 *   - Canonical JSON + SHA-256 (dataHash)
 *   - AES-256-GCM encrypt / decrypt nội dung (Per-Record DEK, IV 96-bit)
 *   - RSA-OAEP-2048 wrap / unwrap DEK (Envelope Encryption)
 *   - Shamir 2-of-3 split / combine DEK 32 byte
 *
 * Dùng `globalThis.crypto.subtle` (Web Crypto API) — cùng API mà trình duyệt sử dụng ở Phase 4.
 * Chạy: `npm run bench --workspace=shared`. Kết quả JSON ghi vào `bench/results/crypto-benchmark.json`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { CRYPTO_PARAMS } from "../src/constants";
import { canonicalize, combineShares, hashCanonical, splitSecret } from "../src/crypto";

const subtle = globalThis.crypto.subtle;

const SIZES = [
  { label: "10KB", bytes: 10 * 1024, iterations: 200 },
  { label: "100KB", bytes: 100 * 1024, iterations: 100 },
  { label: "1MB", bytes: 1024 * 1024, iterations: 30 },
] as const;
const WARMUP = 5;
const KEY_OP_ITERATIONS = 200;

interface Stats {
  operation: string;
  size: string;
  iterations: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

async function measure(
  operation: string,
  size: string,
  iterations: number,
  fn: () => unknown | Promise<unknown>,
): Promise<Stats> {
  for (let i = 0; i < WARMUP; i++) await fn();
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
  return {
    operation,
    size,
    iterations,
    meanMs: round(mean),
    p50Ms: round(percentile(samples, 50)),
    p95Ms: round(percentile(samples, 95)),
    minMs: round(samples[0]!),
    maxMs: round(samples.at(-1)!),
  };
}

/** Tạo hồ sơ FHIR giả có kích thước JSON xấp xỉ `targetBytes` (nhiều Observation). */
function buildRecord(targetBytes: number): unknown {
  const observation = {
    resourceType: "Observation",
    coding: { system: "http://loinc.org", code: "2345-7", display: "Glucose [Mass/volume] in Serum or Plasma" },
    code: "Glucose (Đường huyết đói)",
    valueQuantity: { value: 5.4, unit: "mmol/L" },
    referenceRange: "3.9 - 6.1 mmol/L",
    interpretation: "Normal",
  };
  const record = {
    resourceType: "DiagnosticReport",
    id: "rec-bench-001",
    status: "final",
    conclusion: "Chỉ số đường huyết trong giới hạn bình thường.",
    result: [] as unknown[],
  };
  const perObs = new TextEncoder().encode(JSON.stringify(observation)).length + 1;
  const count = Math.max(1, Math.round(targetBytes / perObs));
  for (let i = 0; i < count; i++) record.result.push({ ...observation, id: `obs-${i}` });
  return record;
}

async function main(): Promise<void> {
  console.log("HealthChain EHR — Crypto Overhead Benchmark");
  console.log(`Node ${process.version} | ${cpus()[0]?.model ?? "unknown CPU"} | warmup=${WARMUP}\n`);

  const rsa = await subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: CRYPTO_PARAMS.RSA_MODULUS_BITS,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: CRYPTO_PARAMS.RSA_HASH,
    },
    true,
    ["wrapKey", "unwrapKey", "encrypt", "decrypt"],
  );

  const results: Stats[] = [];

  for (const { label, bytes, iterations } of SIZES) {
    const record = buildRecord(bytes);
    const plaintext = new TextEncoder().encode(canonicalize(record));
    const actualSize = `${label} (${(plaintext.length / 1024).toFixed(1)}KiB)`;

    const dek = await subtle.generateKey({ name: "AES-GCM", length: CRYPTO_PARAMS.AES_KEY_BITS }, true, [
      "encrypt",
      "decrypt",
    ]);
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(CRYPTO_PARAMS.AES_GCM_IV_BYTES));
    const gcm = { name: "AES-GCM", iv, tagLength: CRYPTO_PARAMS.AES_GCM_TAG_BITS } as const;
    const ciphertext = await subtle.encrypt(gcm, dek, plaintext);

    results.push(await measure("Canonical JSON + SHA-256", actualSize, iterations, () => hashCanonical(record)));
    results.push(
      await measure("AES-256-GCM encrypt", actualSize, iterations, () =>
        // IV mới cho mỗi lần mã hóa như thực tế
        subtle.encrypt({ ...gcm, iv: globalThis.crypto.getRandomValues(new Uint8Array(12)) }, dek, plaintext),
      ),
    );
    results.push(await measure("AES-256-GCM decrypt", actualSize, iterations, () => subtle.decrypt(gcm, dek, ciphertext)));

    // Toàn bộ luồng tạo hồ sơ: hash → sinh DEK → mã hóa → bọc DEK (RSA-OAEP) → tách Shamir 2-of-3
    results.push(
      await measure("E2E tạo hồ sơ (hash+AES+RSA+Shamir)", actualSize, iterations, async () => {
        hashCanonical(record);
        const key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
        const freshIv = globalThis.crypto.getRandomValues(new Uint8Array(12));
        await subtle.encrypt({ name: "AES-GCM", iv: freshIv }, key, plaintext);
        await subtle.wrapKey("raw", key, rsa.publicKey, { name: "RSA-OAEP" });
        splitSecret(new Uint8Array(await subtle.exportKey("raw", key)));
      }),
    );
    // Toàn bộ luồng đọc hồ sơ: mở bọc DEK → giải mã
    const wrappedForRead = await subtle.wrapKey("raw", dek, rsa.publicKey, { name: "RSA-OAEP" });
    results.push(
      await measure("E2E đọc hồ sơ (RSA unwrap+AES decrypt)", actualSize, iterations, async () => {
        const key = await subtle.unwrapKey("raw", wrappedForRead, rsa.privateKey, { name: "RSA-OAEP" }, { name: "AES-GCM" }, false, [
          "decrypt",
        ]);
        await subtle.decrypt(gcm, key, ciphertext);
      }),
    );
  }

  // Thao tác trên khóa không phụ thuộc kích thước hồ sơ (DEK luôn 32 byte)
  const dek = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const wrapped = await subtle.wrapKey("raw", dek, rsa.publicKey, { name: "RSA-OAEP" });
  const rawDek = new Uint8Array(await subtle.exportKey("raw", dek));
  const shares = splitSecret(rawDek);

  results.push(
    await measure("AES-256 DEK generate", "32B key", KEY_OP_ITERATIONS, () =>
      subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]),
    ),
  );
  results.push(
    await measure("RSA-OAEP-2048 wrap DEK", "32B key", KEY_OP_ITERATIONS, () =>
      subtle.wrapKey("raw", dek, rsa.publicKey, { name: "RSA-OAEP" }),
    ),
  );
  results.push(
    await measure("RSA-OAEP-2048 unwrap DEK", "32B key", KEY_OP_ITERATIONS, () =>
      subtle.unwrapKey("raw", wrapped, rsa.privateKey, { name: "RSA-OAEP" }, { name: "AES-GCM" }, true, [
        "encrypt",
        "decrypt",
      ]),
    ),
  );
  results.push(await measure("Shamir 2-of-3 split DEK", "32B key", KEY_OP_ITERATIONS, () => splitSecret(rawDek)));
  results.push(
    await measure("Shamir 2-of-3 combine DEK", "32B key", KEY_OP_ITERATIONS, () => {
      const recovered = combineShares([shares[0]!, shares[2]!]);
      if (!recovered.every((b, i) => b === rawDek[i])) throw new Error("Shamir combine sai!");
    }),
  );

  console.table(
    results.map((r) => ({
      "Thao tác": r.operation,
      "Kích thước": r.size,
      "Số lần": r.iterations,
      "Mean (ms)": r.meanMs,
      "p50 (ms)": r.p50Ms,
      "p95 (ms)": r.p95Ms,
    })),
  );

  const outFile = join(__dirname, "results", "crypto-benchmark.json");
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(
    outFile,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model },
        warmup: WARMUP,
        results,
      },
      null,
      2,
    ),
  );
  console.log(`\nĐã ghi kết quả: ${outFile}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
