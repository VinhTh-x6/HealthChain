import fs from "node:fs";
import path from "node:path";
import { expect } from "chai";
import { ethers } from "hardhat";
import { hashRecordLeaf } from "@healthchain/shared/crypto";
import { buildMerkleTree } from "@healthchain/shared/merkle";
import { FACILITY_A, PATIENT_DID, dataHashOf, deployRegistry, recordIdOf } from "./helpers/fixtures";

/**
 * Gas Benchmark (Kịch bản 5): so sánh chi phí neo N hồ sơ bằng N giao dịch `anchorSingleRecord`
 * với 1 giao dịch `anchorMerkleBatch` (Outbox Worker gom lô) cho N = 10 / 50 / 100.
 * Mỗi kịch bản chạy trên một proxy mới để các lần đo độc lập với nhau.
 */
const BATCH_SIZES = [10, 50, 100] as const;

interface BenchmarkRow {
  "Số hồ sơ": number;
  "Single: tổng gas": string;
  "Single: gas/hồ sơ": string;
  "Merkle: tổng gas": string;
  "Merkle: gas/hồ sơ": string;
  "Tiết kiệm": string;
  "Hệ số": string;
}

const fmt = (value: bigint | number) => Number(value).toLocaleString("en-US");

/** Số liệu thô (không định dạng) ghi ra `contracts/bench/results/gas-benchmark.json` để tổng hợp vào README. */
interface RawBenchmarkRow {
  records: number;
  singleTotalGas: number;
  singleGasPerRecord: number;
  merkleTotalGas: number;
  merkleGasPerRecord: number;
  savingsPercent: number;
  factor: number;
}
const RESULTS_FILE = path.resolve(__dirname, "../bench/results/gas-benchmark.json");

async function freshContext() {
  const [admin, relayer, facilityAdmin, doctor, patient] = await ethers.getSigners();
  const registry = await deployRegistry(admin!, relayer!);
  await registry.connect(admin!).registerFacility(FACILITY_A, facilityAdmin!.address);
  await registry.connect(facilityAdmin!).registerDoctor(FACILITY_A, doctor!.address);
  await registry.connect(relayer!).registerPatient(PATIENT_DID, patient!.address);
  return { registry, relayer: relayer!, doctor: doctor! };
}

describe("GasBenchmark — anchorSingleRecord vs anchorMerkleBatch", function () {
  const rows: BenchmarkRow[] = [];
  const raw: RawBenchmarkRow[] = [];

  after(async function () {
    console.log("\n  ⛽ Gas Benchmark — neo N hồ sơ: N × anchorSingleRecord so với 1 × anchorMerkleBatch");
    console.table(rows);
    if (raw.length !== BATCH_SIZES.length) return; // chỉ ghi file khi chạy đủ cả 3 mức
    const { chainId } = await ethers.provider.getNetwork();
    fs.mkdirSync(path.dirname(RESULTS_FILE), { recursive: true });
    const report = { generatedAt: new Date().toISOString(), chainId: Number(chainId), solc: "0.8.24 (optimizer 200, cancun)", results: raw };
    fs.writeFileSync(RESULTS_FILE, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`  → Đã ghi ${path.relative(process.cwd(), RESULTS_FILE)}`);
  });

  for (const n of BATCH_SIZES) {
    it(`N = ${n}: Merkle Batch rẻ hơn neo từng hồ sơ và proof kiểm chứng được on-chain`, async function () {
      const records = Array.from({ length: n }, (_, i) => ({
        recordId: recordIdOf(`bench-${n}-${i}`),
        dataHash: dataHashOf(`bench-${n}-${i}`),
      }));

      // 1) N giao dịch anchorSingleRecord.
      const single = await freshContext();
      let singleGas = 0n;
      for (const { recordId, dataHash } of records) {
        const tx = await single.registry
          .connect(single.doctor)
          .anchorSingleRecord(recordId, PATIENT_DID, dataHash, ethers.ZeroHash, 2);
        const receipt = await tx.wait();
        singleGas += receipt!.gasUsed;
      }

      // 2) 1 giao dịch anchorMerkleBatch (gốc Merkle tính bằng thư viện dùng chung).
      const batch = await freshContext();
      const leaves = records.map(({ recordId, dataHash }) => hashRecordLeaf(recordId, dataHash));
      const tree = buildMerkleTree(leaves);
      const receipt = await (await batch.registry.connect(batch.relayer).anchorMerkleBatch(1, tree.root, n)).wait();
      const batchGas = receipt!.gasUsed;

      // Kiểm chứng ngẫu nhiên vài lá (đầu, giữa, cuối) bằng proof on-chain.
      for (const index of [0, Math.floor(n / 2), n - 1]) {
        expect(await batch.registry.verifyRecordInBatch(1, leaves[index]!, tree.getProofByIndex(index))).to.equal(true);
      }

      expect(batchGas).to.be.lessThan(singleGas);
      const savings = Number(((singleGas - batchGas) * 10_000n) / singleGas) / 100;
      rows.push({
        "Số hồ sơ": n,
        "Single: tổng gas": fmt(singleGas),
        "Single: gas/hồ sơ": fmt(singleGas / BigInt(n)),
        "Merkle: tổng gas": fmt(batchGas),
        "Merkle: gas/hồ sơ": fmt(batchGas / BigInt(n)),
        "Tiết kiệm": `${savings.toFixed(2)}%`,
        "Hệ số": `${(Number(singleGas) / Number(batchGas)).toFixed(1)}×`,
      });
      raw.push({
        records: n,
        singleTotalGas: Number(singleGas),
        singleGasPerRecord: Number(singleGas / BigInt(n)),
        merkleTotalGas: Number(batchGas),
        merkleGasPerRecord: Number(batchGas / BigInt(n)),
        savingsPercent: savings,
        factor: Number((Number(singleGas) / Number(batchGas)).toFixed(2)),
      });
    });
  }
});
