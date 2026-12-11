import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Category } from "@healthchain/shared/constants";
import type { RelayerTxSender, SendOptions } from "../../src/chain/txSender";
import { computeBackoffMs } from "../../src/workers/backoff";
import { OutboxWorker, type OutboxWorkerOptions } from "../../src/workers/outboxWorker";
import { sampleLabReport } from "../../prisma/demo/sampleRecords";
import { createHarness, createRecord, type Actor, type Harness } from "../helpers/harness";

const networkError = () => Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8546"), { code: "ECONNREFUSED" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Bọc Relayer thật: `failures` lần gửi đầu ném lỗi mạng (không broadcast). */
class FlakySender implements RelayerTxSender {
  calls = 0;
  constructor(
    private readonly inner: RelayerTxSender,
    private failures: number,
    private readonly mode: "before-broadcast" | "after-mined" = "before-broadcast",
  ) {}
  get address() {
    return this.inner.address;
  }
  async send(method: string, args: readonly unknown[], options?: SendOptions) {
    this.calls++;
    if (this.failures > 0) {
      this.failures--;
      if (this.mode === "after-mined") {
        await this.inner.send(method, args, options);
        throw Object.assign(new Error("timeout waiting for receipt"), { code: "TIMEOUT" });
      }
      throw networkError();
    }
    return this.inner.send(method, args, options);
  }
  checkReceipt(hash: string) {
    return this.inner.checkReceipt(hash);
  }
}

describe("Outbox Worker — retry/backoff, phục hồi, nonce tuần tự & Event Indexer", () => {
  let h: Harness;
  let doctor: Actor;
  let patient: Actor;
  let seq = 0;

  beforeAll(async () => {
    h = await createHarness();
    doctor = await h.actor("doctorA");
    patient = await h.actor("patientNam");
    await h.worker.drain();
  });
  afterAll(async () => {
    await h?.close();
  });

  const workerWith = (sender: RelayerTxSender, overrides: Partial<OutboxWorkerOptions> = {}) =>
    new OutboxWorker({
      prisma: h.ctx.prisma,
      sender,
      reader: h.ctx.reader,
      options: { ...h.ctx.config.outbox, retryBaseMs: 50, retryMaxMs: 200, ...overrides },
    });

  const newRecord = async () => {
    const resource = sampleLabReport(`rec-worker-${seq++}`, h.secrets.patient.patientDidHash, "2026-10-12T09:30:00+07:00");
    const r = await createRecord(h, doctor, patient, resource, Category.LAB_RESULT, "DiagnosticReport");
    expect(r.status).toBe(202);
    return r.id;
  };

  const jobOf = (recordId: string) =>
    h.ctx.prisma.outboxJob.findFirstOrThrow({ where: { jobType: "ANCHOR_RECORD", payload: { path: ["recordId"], equals: recordId } } });

  it("computeBackoffMs: tăng gấp đôi theo lần thử, có trần và jitter ≤ 20%", () => {
    expect(computeBackoffMs(0, 1000, 60_000, () => 0)).toBe(1000);
    expect(computeBackoffMs(3, 1000, 60_000, () => 0)).toBe(8000);
    expect(computeBackoffMs(20, 1000, 60_000, () => 0)).toBe(60_000);
    expect(computeBackoffMs(20, 1000, 60_000, () => 0.999)).toBeLessThanOrEqual(72_000);
    expect(computeBackoffMs(2, 1000, 60_000, () => 0.5)).toBeGreaterThan(4000);
  });

  it("mất mạng khi neo → retry với backoff, hồ sơ vẫn PENDING_ANCHOR, sau đó neo thành công", async () => {
    const id = await newRecord();
    const sender = new FlakySender(h.runtime.relayer, 2);
    const worker = workerWith(sender);

    const first = await worker.runOnce({ forceFlush: true });
    expect(first.retried).toBe(1);
    expect(first.batches).toHaveLength(0);
    let job = await jobOf(id);
    expect(job.status).toBe("PENDING");
    expect(job.retryCount).toBe(1);
    expect(job.nextRetryAt.getTime()).toBeGreaterThan(Date.now() - 50);
    expect(job.lastError).toContain("NETWORK");
    const rec = await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id } });
    expect(rec.anchorStatus).toBe("PENDING_ANCHOR");
    expect(rec.merkleBatchId).toBeNull();

    // Chưa tới hạn retry → không gửi lại.
    const tooEarly = await worker.runOnce({ forceFlush: true });
    expect(tooEarly.batches.length + tooEarly.retried).toBeLessThanOrEqual(1);

    for (let i = 0; i < 20; i++) {
      await sleep(150);
      await worker.runOnce({ forceFlush: true });
      if ((await jobOf(id)).status === "DONE") break;
    }
    job = await jobOf(id);
    expect(job.status).toBe("DONE");
    expect(job.retryCount).toBe(2);
    expect(sender.calls).toBe(3);
    const anchored = await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id } });
    expect(anchored.anchorStatus).toBe("ANCHORED");
    expect(await h.ctx.prisma.merkleBatch.count({ where: { status: "FAILED" } })).toBeGreaterThanOrEqual(2);
  });

  it("vượt OUTBOX_MAX_RETRIES → job FAILED, hồ sơ FAILED", async () => {
    const id = await newRecord();
    const worker = workerWith(new FlakySender(h.runtime.relayer, 100), { maxRetries: 1 });
    await worker.runOnce({ forceFlush: true });
    for (let i = 0; i < 20 && (await jobOf(id)).status !== "FAILED"; i++) {
      await sleep(150);
      await worker.runOnce({ forceFlush: true });
    }
    const job = await jobOf(id);
    expect(job.status).toBe("FAILED");
    expect((await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id } })).anchorStatus).toBe("FAILED");
  });

  it("giao dịch đã mined nhưng client báo timeout → đối chiếu on-chain, KHÔNG neo trùng", async () => {
    const id = await newRecord();
    const sender = new FlakySender(h.runtime.relayer, 1, "after-mined");
    const run = await workerWith(sender).runOnce({ forceFlush: true });
    expect(run.processed).toBe(1);
    expect(run.retried).toBe(0);
    expect(sender.calls).toBe(1);
    const rec = await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id } });
    expect(rec.anchorStatus).toBe("ANCHORED");
    expect(rec.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    const batch = await h.ctx.prisma.merkleBatch.findUniqueOrThrow({ where: { id: rec.merkleBatchId! } });
    expect(batch.status).toBe("ANCHORED");
    expect((await h.ctx.reader.merkleBatch(batch.id)).merkleRoot).toBe(batch.merkleRoot.toLowerCase());
  });

  it("lô SUBMITTING bị bỏ dở (crash) được phục hồi khi khởi động", async () => {
    const id = await newRecord();
    // Giả lập crash: lô đã ghi DB nhưng chưa gửi giao dịch, job kẹt ở PROCESSING.
    const batchId = BigInt(Date.now()) * 10n;
    await h.ctx.prisma.merkleBatch.create({ data: { id: batchId, merkleRoot: `0x${"77".repeat(32)}`, recordCount: 1, status: "SUBMITTING" } });
    await h.ctx.prisma.healthRecord.update({ where: { id }, data: { merkleBatchId: batchId, merkleProof: [] } });
    await h.ctx.prisma.outboxJob.update({ where: { id: (await jobOf(id)).id }, data: { status: "PROCESSING", lockedAt: new Date() } });

    const worker = workerWith(h.runtime.relayer);
    await worker.recover({ all: true });
    expect((await h.ctx.prisma.merkleBatch.findUniqueOrThrow({ where: { id: batchId } })).status).toBe("FAILED");
    expect((await jobOf(id)).status).toBe("PENDING");
    await worker.runOnce({ forceFlush: true });
    expect((await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id } })).anchorStatus).toBe("ANCHORED");
  });

  it("Relayer gửi song song vẫn giữ nonce tuần tự, không trùng", async () => {
    const did = h.secrets.patient.patientDidHash;
    const recordId = h.secrets.records.labResult;
    const sent = await Promise.all(
      Array.from({ length: 6 }, () => h.runtime.relayer.send("logAccess", [recordId, did, doctor.wallet.address, 0])),
    );
    const nonces = await Promise.all(sent.map(async (s) => (await h.ctx.chain.provider.getTransaction(s.hash))!.nonce));
    expect(new Set(nonces).size).toBe(6);
    expect(Math.max(...nonces) - Math.min(...nonces)).toBe(5);
  });

  it("Event Indexer đồng bộ AccessLogged → audit_logs, chạy lại không tạo bản ghi trùng", async () => {
    await h.indexer.runOnce();
    const count = await h.ctx.prisma.auditLog.count();
    expect(count).toBeGreaterThan(0);
    const viewed = await h.ctx.prisma.auditLog.findFirst({ where: { accessType: "NORMAL", accessorAddress: { equals: doctor.wallet.address, mode: "insensitive" } } });
    expect(viewed?.accessorName).toBe("BS. Trần Minh Tuấn");

    await h.indexer.runOnce();
    expect(await h.ctx.prisma.auditLog.count()).toBe(count);
    // Xóa con trỏ → quét lại từ block deploy vẫn idempotent.
    await h.ctx.prisma.chainSyncState.deleteMany({});
    await h.indexer.runOnce();
    expect(await h.ctx.prisma.auditLog.count()).toBe(count);
  });
});
