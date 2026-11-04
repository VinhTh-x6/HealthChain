import { Client } from "pg";
import { hashRecordLeaf } from "@healthchain/shared/crypto";
import { RecordMerkleTree } from "@healthchain/shared/merkle";
import { decodeChainError } from "../chain/errors";
import type { RegistryReader } from "../chain/registry";
import { ChainTxError, type RelayerTxSender } from "../chain/txSender";
import { PG_SESSION_OPTIONS } from "../db/prisma";
import { Prisma, type OutboxJobType, type PrismaClient } from "../generated/prisma/client";
import { createLogger, errorMeta } from "../lib/logger";
import type { OutboxPayloads } from "../services/outbox";
import { computeBackoffMs } from "./backoff";

export interface OutboxWorkerOptions {
  batchSize: number;
  batchMaxWaitMs: number;
  pollIntervalMs: number;
  maxRetries: number;
  retryBaseMs: number;
  retryMaxMs: number;
  lockTimeoutMs: number;
  singleJobsPerRun: number;
}

export interface AnchoredBatch {
  batchId: bigint;
  merkleRoot: string;
  recordCount: number;
  txHash: string;
  gasUsed: bigint;
}

export interface OutboxRunResult {
  batches: AnchoredBatch[];
  processed: number;
  retried: number;
  failed: number;
  /** ms tới lúc lô đang gom đủ hạn chờ (`OUTBOX_BATCH_MAX_WAIT_MS`), null nếu không có job neo. */
  nextAnchorDueMs: number | null;
}

interface ClaimedJob {
  id: bigint;
  jobType: OutboxJobType;
  payload: unknown;
  retryCount: number;
  signer: string | null;
  txHash: string | null;
}

/** Lỗi nghiệp vụ không thể khắc phục bằng thử lại (dữ liệu sai, chữ ký sai...). */
class PermanentJobError extends Error {}

/** Khóa tư vấn PostgreSQL đảm bảo chỉ MỘT Outbox Worker gửi giao dịch Relayer (nonce tuần tự, FIFO theo chữ ký). */
const LEADER_LOCK_KEY = 73_100_001;

type RawJobRow = {
  id: bigint;
  job_type: OutboxJobType;
  payload: unknown;
  retry_count: number;
  signer: string | null;
  tx_hash: string | null;
};

const toJob = (r: RawJobRow): ClaimedJob => ({
  id: r.id,
  jobType: r.job_type,
  payload: r.payload,
  retryCount: r.retry_count,
  signer: r.signer,
  txHash: r.tx_hash,
});

/**
 * Outbox Worker — người gửi giao dịch Relayer duy nhất:
 *  1. Gom các hồ sơ `PENDING_ANCHOR` thành Merkle Tree → `anchorMerkleBatch` (đủ `batchSize` hoặc quá `batchMaxWaitMs`).
 *  2. Xử lý tuần tự FIFO các job đơn: REGISTER_PATIENT, GRANT/REVOKE_CONSENT, SHRED_RECORD, LOG_ACCESS
 *     (giữ đúng thứ tự nonce EIP-712 của từng bệnh nhân).
 *  3. Lỗi mạng/nonce/timeout → retry exponential backoff; lỗi nghiệp vụ → FAILED.
 *  4. Phục hồi sau crash: job PROCESSING quá hạn khóa, lô SUBMITTING được đối chiếu với trạng thái on-chain.
 */
export class OutboxWorker {
  private readonly log = createLogger("outbox-worker");
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticking: Promise<void> | null = null;
  private wakeRequested = false;
  private lastBatchId = 0n;
  private leaderClient: Client | null = null;

  constructor(
    private readonly deps: {
      prisma: PrismaClient;
      sender: RelayerTxSender;
      reader: RegistryReader;
      options: OutboxWorkerOptions;
      /** Cần cho khóa leader khi chạy `start()`; `runOnce()` (test) không cần. */
      databaseUrl?: string;
    },
  ) {}

  private get prisma() {
    return this.deps.prisma;
  }

  private get opts() {
    return this.deps.options;
  }

  // ---------------------------------------------------------------------------
  // Vòng lặp
  // ---------------------------------------------------------------------------

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.acquireLeadership();
    if (!this.running) return;
    await this.recover({ all: true }).catch((e: unknown) => this.log.error("Phục hồi khởi động thất bại", errorMeta(e)));
    this.log.info("Outbox Worker đã chạy", { batchSize: this.opts.batchSize, relayer: this.deps.sender.address });
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.ticking;
    if (this.leaderClient) {
      await this.leaderClient.end().catch(() => undefined);
      this.leaderClient = null;
    }
  }

  /** Được gọi từ HTTP khi có job mới → chạy sớm (gộp các lần đánh thức liên tiếp). */
  wake(): void {
    if (!this.running) return;
    if (this.ticking) {
      this.wakeRequested = true;
      return;
    }
    this.schedule(25);
  }

  private async acquireLeadership(): Promise<void> {
    if (!this.deps.databaseUrl) return;
    while (this.running) {
      const client = new Client({ connectionString: this.deps.databaseUrl, options: PG_SESSION_OPTIONS });
      try {
        await client.connect();
        const res = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [LEADER_LOCK_KEY]);
        if (res.rows[0]?.locked) {
          this.leaderClient = client;
          client.on("error", (e) => this.log.error("Mất kết nối khóa leader", errorMeta(e)));
          return;
        }
        await client.end();
        this.log.info("Đã có Outbox Worker khác giữ quyền leader — chờ...");
      } catch (error) {
        await client.end().catch(() => undefined);
        this.log.warn("Không lấy được khóa leader, thử lại", errorMeta(error));
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    let next = this.opts.pollIntervalMs;
    this.ticking = (async () => {
      try {
        const result = await this.runOnce();
        if (result.nextAnchorDueMs !== null) next = Math.min(next, Math.max(25, result.nextAnchorDueMs));
      } catch (error) {
        this.log.error("Chu kỳ Outbox thất bại", errorMeta(error));
      }
    })();
    await this.ticking;
    this.ticking = null;
    if (this.wakeRequested) {
      this.wakeRequested = false;
      next = 0;
    }
    this.schedule(next);
  }

  /** Một chu kỳ xử lý đầy đủ (test gọi trực tiếp để tất định). `forceFlush` bỏ qua thời gian chờ gom lô. */
  async runOnce(options: { forceFlush?: boolean } = {}): Promise<OutboxRunResult> {
    const result: OutboxRunResult = { batches: [], processed: 0, retried: 0, failed: 0, nextAnchorDueMs: null };
    await this.recover({ all: false });
    await this.processAnchorJobs(options.forceFlush ?? false, result);
    await this.processSingleJobs(result);
    await this.housekeeping();
    return result;
  }

  /** Chạy tới khi hàng đợi trống (dùng trong test/benchmark). */
  async drain(maxRounds = 50): Promise<OutboxRunResult> {
    const total: OutboxRunResult = { batches: [], processed: 0, retried: 0, failed: 0, nextAnchorDueMs: null };
    for (let i = 0; i < maxRounds; i++) {
      const r = await this.runOnce({ forceFlush: true });
      total.batches.push(...r.batches);
      total.processed += r.processed;
      total.retried += r.retried;
      total.failed += r.failed;
      const pending = await this.prisma.outboxJob.count({
        where: { status: { in: ["PENDING", "PROCESSING"] }, nextRetryAt: { lte: new Date() } },
      });
      if (pending === 0) break;
    }
    return total;
  }

  // ---------------------------------------------------------------------------
  // Phục hồi sau crash
  // ---------------------------------------------------------------------------

  async recover(options: { all: boolean }): Promise<void> {
    const cutoff = new Date(Date.now() - this.opts.lockTimeoutMs);
    const batches = await this.prisma.merkleBatch.findMany({
      where: { status: "SUBMITTING", ...(options.all ? {} : { createdAt: { lt: cutoff } }) },
    });
    for (const batch of batches) {
      const onChain = await this.deps.reader.merkleBatch(batch.id);
      if (onChain.anchoredAt !== 0 && onChain.merkleRoot === batch.merkleRoot.toLowerCase()) {
        this.log.info("Phục hồi: lô đã neo on-chain, hoàn tất DB", { batchId: batch.id });
        await this.finalizeBatch(batch.id, batch.txHash ?? "", null);
      } else {
        this.log.warn("Phục hồi: lô chưa lên chuỗi, trả hồ sơ về hàng đợi", { batchId: batch.id });
        await this.releaseBatch(batch.id, "Phục hồi sau gián đoạn");
      }
    }
    await this.prisma.$executeRaw`
      UPDATE outbox_jobs SET status = 'PENDING'::"OutboxStatus", locked_at = NULL, updated_at = timezone('UTC', now())
      WHERE status = 'PROCESSING'::"OutboxStatus"
        AND (${options.all}::boolean OR locked_at < ${cutoff})`;
  }

  // ---------------------------------------------------------------------------
  // 1. Merkle Batch Anchoring
  // ---------------------------------------------------------------------------

  private async claim(kind: "ANCHOR" | "SINGLE", limit: number): Promise<ClaimedJob[]> {
    const rows =
      kind === "ANCHOR"
        ? await this.prisma.$queryRaw<RawJobRow[]>`
            UPDATE outbox_jobs SET status = 'PROCESSING'::"OutboxStatus", locked_at = timezone('UTC', now()), updated_at = timezone('UTC', now())
            WHERE id IN (
              SELECT id FROM outbox_jobs
              WHERE job_type = 'ANCHOR_RECORD'::"OutboxJobType" AND status = 'PENDING'::"OutboxStatus"
                AND next_retry_at <= timezone('UTC', now())
              ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
            RETURNING id, job_type, payload, retry_count, signer, tx_hash`
        : await this.prisma.$queryRaw<RawJobRow[]>`
            UPDATE outbox_jobs SET status = 'PROCESSING'::"OutboxStatus", locked_at = timezone('UTC', now()), updated_at = timezone('UTC', now())
            WHERE id IN (
              SELECT id FROM outbox_jobs
              WHERE job_type <> 'ANCHOR_RECORD'::"OutboxJobType" AND status = 'PENDING'::"OutboxStatus"
                AND next_retry_at <= timezone('UTC', now())
              ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
            RETURNING id, job_type, payload, retry_count, signer, tx_hash`;
    return rows.map(toJob).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  private async processAnchorJobs(forceFlush: boolean, result: OutboxRunResult): Promise<void> {
    for (let round = 0; round < 20; round++) {
      const [stats] = await this.prisma.$queryRaw<Array<{ count: bigint; oldest: Date | null }>>`
        SELECT count(*)::bigint AS count, min(created_at) AS oldest FROM outbox_jobs
        WHERE job_type = 'ANCHOR_RECORD'::"OutboxJobType" AND status = 'PENDING'::"OutboxStatus"
          AND next_retry_at <= timezone('UTC', now())`;
      const count = Number(stats?.count ?? 0n);
      if (count === 0 || !stats?.oldest) return;
      const ageMs = Date.now() - stats.oldest.getTime();
      if (!forceFlush && count < this.opts.batchSize && ageMs < this.opts.batchMaxWaitMs) {
        result.nextAnchorDueMs = this.opts.batchMaxWaitMs - ageMs;
        return;
      }
      const jobs = await this.claim("ANCHOR", this.opts.batchSize);
      if (jobs.length === 0) return;
      await this.anchorBatch(jobs, result);
      if (count <= this.opts.batchSize) return;
    }
  }

  private async nextBatchId(): Promise<bigint> {
    let id = BigInt(Date.now());
    if (id <= this.lastBatchId) id = this.lastBatchId + 1n;
    for (;;) {
      const [inDb, onChain] = await Promise.all([
        this.prisma.merkleBatch.findUnique({ where: { id }, select: { id: true } }),
        this.deps.reader.merkleBatch(id),
      ]);
      if (!inDb && onChain.anchoredAt === 0) break;
      id += 1n;
    }
    this.lastBatchId = id;
    return id;
  }

  private async anchorBatch(jobs: ClaimedJob[], result: OutboxRunResult): Promise<void> {
    const recordIdOf = (job: ClaimedJob) => (job.payload as OutboxPayloads["ANCHOR_RECORD"]).recordId;
    const records = await this.prisma.healthRecord.findMany({
      where: { id: { in: [...new Set(jobs.map(recordIdOf))] } },
      select: { id: true, dataHash: true, anchorStatus: true },
      orderBy: { id: "asc" },
    });
    const eligible = records.filter((r) => r.anchorStatus === "PENDING_ANCHOR" || r.anchorStatus === "FAILED");
    const eligibleIds = new Set(eligible.map((r) => r.id));
    const skipped = jobs.filter((j) => !eligibleIds.has(recordIdOf(j)));
    if (skipped.length > 0) {
      await this.prisma.outboxJob.updateMany({
        where: { id: { in: skipped.map((j) => j.id) } },
        data: { status: "DONE", lockedAt: null, lastError: "Bỏ qua: hồ sơ không còn ở trạng thái chờ neo" },
      });
    }
    const batchJobs = jobs.filter((j) => eligibleIds.has(recordIdOf(j)));
    if (eligible.length === 0) return;

    const tree = new RecordMerkleTree(eligible.map((r) => hashRecordLeaf(r.id, r.dataHash)));
    const batchId = await this.nextBatchId();
    await this.prisma.$transaction(
      async (tx) => {
        await tx.merkleBatch.create({
          data: { id: batchId, merkleRoot: tree.root, recordCount: eligible.length, status: "SUBMITTING" },
        });
        for (const [i, record] of eligible.entries()) {
          await tx.healthRecord.update({
            where: { id: record.id },
            data: { merkleBatchId: batchId, merkleProof: tree.getProofByIndex(i) },
          });
        }
      },
      { timeout: 30_000 },
    );

    try {
      const sent = await this.deps.sender.send("anchorMerkleBatch", [batchId, tree.root, eligible.length], {
        onBroadcast: async (hash) => {
          await this.prisma.merkleBatch.update({ where: { id: batchId }, data: { txHash: hash } });
        },
      });
      await this.finalizeBatch(batchId, sent.hash, sent.blockNumber);
      result.batches.push({ batchId, merkleRoot: tree.root, recordCount: eligible.length, txHash: sent.hash, gasUsed: sent.gasUsed });
      result.processed += batchJobs.length;
      this.log.info("Đã neo Merkle Batch", { batchId, records: eligible.length, txHash: sent.hash });
    } catch (error) {
      // Giao dịch có thể đã mined dù client báo lỗi (timeout) → đối chiếu on-chain trước khi trả lại hàng đợi.
      const onChain = await this.deps.reader.merkleBatch(batchId).catch(() => null);
      if (onChain && onChain.anchoredAt !== 0 && onChain.merkleRoot === tree.root.toLowerCase()) {
        const batch = await this.prisma.merkleBatch.findUnique({ where: { id: batchId } });
        await this.finalizeBatch(batchId, batch?.txHash ?? "", null);
        result.processed += batchJobs.length;
        return;
      }
      const decoded = decodeChainError(error);
      this.log.warn("Neo Merkle Batch thất bại", { batchId, kind: decoded.kind, reason: decoded.reason, error: decoded.raw.slice(0, 300) });
      await this.prisma.$transaction([
        this.prisma.merkleBatch.update({ where: { id: batchId }, data: { status: "FAILED" } }),
        this.prisma.healthRecord.updateMany({
          where: { merkleBatchId: batchId },
          data: { merkleBatchId: null, merkleProof: Prisma.DbNull },
        }),
      ]);
      for (const job of batchJobs) {
        const outcome = await this.scheduleRetry(job, `${decoded.kind}: ${decoded.message} ${decoded.raw.slice(0, 500)}`, true);
        if (outcome === "FAILED") {
          result.failed++;
          await this.prisma.healthRecord.updateMany({
            where: { id: recordIdOf(job), anchorStatus: "PENDING_ANCHOR" },
            data: { anchorStatus: "FAILED" },
          });
        } else result.retried++;
      }
    }
  }

  /** Lô đã lên chuỗi: cập nhật lô, hồ sơ (ANCHORED + txHash) và job (DONE) trong một transaction. */
  private async finalizeBatch(batchId: bigint, txHash: string, blockNumber: number | null): Promise<void> {
    const records = await this.prisma.healthRecord.findMany({ where: { merkleBatchId: batchId }, select: { id: true } });
    const ids = records.map((r) => r.id);
    await this.prisma.$transaction([
      this.prisma.merkleBatch.update({
        where: { id: batchId },
        data: { status: "ANCHORED", txHash: txHash || null, anchoredAt: new Date(), ...(blockNumber !== null ? { blockNumber } : {}) },
      }),
      this.prisma.healthRecord.updateMany({
        where: { id: { in: ids }, anchorStatus: { in: ["PENDING_ANCHOR", "FAILED"] } },
        data: { anchorStatus: "ANCHORED", txHash: txHash || null },
      }),
      this.prisma.healthRecord.updateMany({
        where: { id: { in: ids }, anchorStatus: "SHREDDED", txHash: null },
        data: { txHash: txHash || null },
      }),
      this.prisma.$executeRaw`
        UPDATE outbox_jobs SET status = 'DONE'::"OutboxStatus", locked_at = NULL, last_error = NULL,
          tx_hash = ${txHash || null}, updated_at = timezone('UTC', now())
        WHERE job_type = 'ANCHOR_RECORD'::"OutboxJobType" AND status IN ('PROCESSING'::"OutboxStatus", 'PENDING'::"OutboxStatus")
          AND payload->>'recordId' = ANY(${ids}::text[])`,
    ]);
  }

  /** Lô không lên được chuỗi: gỡ liên kết hồ sơ, trả job về hàng đợi. */
  private async releaseBatch(batchId: bigint, reason: string): Promise<void> {
    const records = await this.prisma.healthRecord.findMany({ where: { merkleBatchId: batchId }, select: { id: true } });
    const ids = records.map((r) => r.id);
    await this.prisma.$transaction([
      this.prisma.merkleBatch.update({ where: { id: batchId }, data: { status: "FAILED" } }),
      this.prisma.healthRecord.updateMany({
        where: { merkleBatchId: batchId },
        data: { merkleBatchId: null, merkleProof: Prisma.DbNull },
      }),
      this.prisma.$executeRaw`
        UPDATE outbox_jobs SET status = 'PENDING'::"OutboxStatus", locked_at = NULL, last_error = ${reason},
          updated_at = timezone('UTC', now())
        WHERE job_type = 'ANCHOR_RECORD'::"OutboxJobType" AND status = 'PROCESSING'::"OutboxStatus"
          AND payload->>'recordId' = ANY(${ids}::text[])`,
    ]);
  }

  // ---------------------------------------------------------------------------
  // 2. Job đơn (FIFO)
  // ---------------------------------------------------------------------------

  private async processSingleJobs(result: OutboxRunResult): Promise<void> {
    const jobs = await this.claim("SINGLE", this.opts.singleJobsPerRun);
    const deferredSigners = new Set<string>();
    for (const job of jobs) {
      if (job.signer) {
        // Chữ ký của cùng bệnh nhân phải lên chuỗi đúng thứ tự nonce → hoãn nếu còn job trước đó chưa xong.
        const earlier = deferredSigners.has(job.signer)
          ? 1
          : await this.prisma.outboxJob.count({
              where: { signer: job.signer, id: { lt: job.id }, status: { in: ["PENDING", "PROCESSING"] } },
            });
        if (earlier > 0) {
          deferredSigners.add(job.signer);
          await this.prisma.outboxJob.update({ where: { id: job.id }, data: { status: "PENDING", lockedAt: null } });
          continue;
        }
      }
      try {
        const txHash = await this.executeSingle(job);
        await this.prisma.outboxJob.update({
          where: { id: job.id },
          data: { status: "DONE", lockedAt: null, lastError: null, ...(txHash ? { txHash } : {}) },
        });
        result.processed++;
      } catch (error) {
        const decoded = decodeChainError(error);
        const permanent =
          error instanceof PermanentJobError ||
          error instanceof ChainTxError ||
          (decoded.kind === "REVERT" && !decoded.retryable);
        const message =
          error instanceof PermanentJobError ? error.message : `${decoded.kind}: ${decoded.message} ${decoded.raw.slice(0, 500)}`;
        if (permanent && decoded.reason === "ConsentNotActive" && job.jobType === "REVOKE_CONSENT") {
          // Consent đã không còn hiệu lực on-chain → mục tiêu thu hồi đã đạt.
          await this.prisma.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, lastError: message } });
          result.processed++;
          continue;
        }
        const outcome = permanent ? await this.markFailed(job, message) : await this.scheduleRetry(job, message, false);
        if (outcome === "FAILED") {
          result.failed++;
          await this.onPermanentFailure(job).catch((e: unknown) => this.log.error("Xử lý thất bại vĩnh viễn lỗi", errorMeta(e)));
        } else {
          result.retried++;
        }
        if (job.signer) deferredSigners.add(job.signer);
        this.log.warn("Job Outbox lỗi", { jobId: job.id, jobType: job.jobType, outcome, reason: decoded.reason, kind: decoded.kind });
      }
    }
  }

  private async saveTxHash(jobId: bigint, hash: string): Promise<void> {
    await this.prisma.outboxJob.update({ where: { id: jobId }, data: { txHash: hash } });
  }

  /** Thực thi 1 job; trả txHash (null nếu không cần giao dịch — trạng thái on-chain đã đúng). */
  private async executeSingle(job: ClaimedJob): Promise<string | null> {
    const { sender, reader } = this.deps;
    const onBroadcast = (hash: string) => this.saveTxHash(job.id, hash);

    // Lần thử trước đã broadcast: kiểm tra kết quả thay vì gửi lại chữ ký (tránh tiêu nonce 2 lần).
    if (job.txHash) {
      const ok = await sender.checkReceipt(job.txHash);
      if (ok === true) {
        await this.applySuccess(job, job.txHash);
        return job.txHash;
      }
      if (ok === null) throw new Error(`Giao dịch ${job.txHash} chưa được xác nhận`);
      // ok === false: giao dịch trước bị revert → thử gửi lại bên dưới (staticCall sẽ phát hiện lỗi nghiệp vụ).
    }

    switch (job.jobType) {
      case "REGISTER_PATIENT": {
        const p = job.payload as OutboxPayloads["REGISTER_PATIENT"];
        const owner = await reader.patientOwner(p.patientDidHash);
        if (owner.toLowerCase() === p.wallet.toLowerCase()) {
          await this.applySuccess(job, null);
          return null;
        }
        if (!/^0x0{40}$/i.test(owner)) throw new PermanentJobError("Định danh bệnh nhân đã gắn với ví khác on-chain");
        const sent = await sender.send("registerPatient", [p.patientDidHash, p.wallet], { onBroadcast });
        await this.applySuccess(job, sent.hash);
        return sent.hash;
      }
      case "GRANT_CONSENT": {
        const p = job.payload as OutboxPayloads["GRANT_CONSENT"];
        const sent = await sender.send(
          "grantConsentWithSig",
          [p.patientDidHash, p.patientSigner, p.doctorWallet, p.categoryBitmask, BigInt(p.expiresAt), BigInt(p.deadline), p.signature],
          { onBroadcast },
        );
        await this.applySuccess(job, sent.hash);
        return sent.hash;
      }
      case "REVOKE_CONSENT": {
        const p = job.payload as OutboxPayloads["REVOKE_CONSENT"];
        const sent = await sender.send(
          "revokeConsentWithSig",
          [p.patientDidHash, p.patientSigner, p.doctorWallet, BigInt(p.deadline), p.signature],
          { onBroadcast },
        );
        await this.applySuccess(job, sent.hash);
        return sent.hash;
      }
      case "SHRED_RECORD": {
        const p = job.payload as OutboxPayloads["SHRED_RECORD"];
        if (await reader.isShredded(p.recordId)) {
          await this.applySuccess(job, null);
          return null;
        }
        const sent = await sender.send("markRecordShredded", [p.recordId, p.patientDidHash, BigInt(p.deadline), p.signature], {
          onBroadcast,
        });
        await this.applySuccess(job, sent.hash);
        return sent.hash;
      }
      case "LOG_ACCESS": {
        const p = job.payload as OutboxPayloads["LOG_ACCESS"];
        const sent = await sender.send("logAccess", [p.recordId, p.patientDidHash, p.accessor, p.accessType], { onBroadcast });
        return sent.hash;
      }
      case "ANCHOR_RECORD":
        throw new PermanentJobError("ANCHOR_RECORD không xử lý ở luồng job đơn");
    }
  }

  /** Cập nhật bảng nghiệp vụ sau khi giao dịch thành công. */
  private async applySuccess(job: ClaimedJob, txHash: string | null): Promise<void> {
    switch (job.jobType) {
      case "REGISTER_PATIENT": {
        const p = job.payload as OutboxPayloads["REGISTER_PATIENT"];
        await this.prisma.user.update({ where: { id: p.userId }, data: { onChainStatus: "CONFIRMED" } });
        return;
      }
      case "GRANT_CONSENT": {
        const p = job.payload as OutboxPayloads["GRANT_CONSENT"];
        await this.prisma.consent.update({ where: { id: p.consentId }, data: { onChainStatus: "CONFIRMED", grantTxHash: txHash } });
        return;
      }
      case "REVOKE_CONSENT": {
        const p = job.payload as OutboxPayloads["REVOKE_CONSENT"];
        await this.prisma.consent.update({ where: { id: p.consentId }, data: { revokeTxHash: txHash } });
        return;
      }
      case "SHRED_RECORD": {
        const p = job.payload as OutboxPayloads["SHRED_RECORD"];
        if (txHash) await this.prisma.healthRecord.update({ where: { id: p.recordId }, data: { shredTxHash: txHash } });
        return;
      }
      default:
        return;
    }
  }

  /** Thất bại vĩnh viễn: hoàn tác trạng thái nghiệp vụ tương ứng (vd consent không lên được chuỗi → hủy khóa chia sẻ). */
  private async onPermanentFailure(job: ClaimedJob): Promise<void> {
    switch (job.jobType) {
      case "REGISTER_PATIENT": {
        const p = job.payload as OutboxPayloads["REGISTER_PATIENT"];
        await this.prisma.user.update({ where: { id: p.userId }, data: { onChainStatus: "FAILED" } });
        return;
      }
      case "GRANT_CONSENT": {
        const p = job.payload as OutboxPayloads["GRANT_CONSENT"];
        await this.prisma.$transaction([
          this.prisma.consent.update({ where: { id: p.consentId }, data: { onChainStatus: "FAILED" } }),
          this.prisma.wrappedKey.deleteMany({ where: { consentId: p.consentId } }),
        ]);
        return;
      }
      default:
        return;
    }
  }

  private async markFailed(job: ClaimedJob, message: string): Promise<"FAILED"> {
    await this.prisma.outboxJob.update({
      where: { id: job.id },
      data: { status: "FAILED", lockedAt: null, lastError: message.slice(0, 2000), retryCount: job.retryCount + 1 },
    });
    return "FAILED";
  }

  /** Exponential backoff; vượt `maxRetries` → FAILED. */
  private async scheduleRetry(job: ClaimedJob, message: string, _anchor: boolean): Promise<"RETRY" | "FAILED"> {
    const attempt = job.retryCount + 1;
    if (attempt > this.opts.maxRetries) return this.markFailed(job, message);
    const delay = computeBackoffMs(job.retryCount, this.opts.retryBaseMs, this.opts.retryMaxMs);
    await this.prisma.outboxJob.update({
      where: { id: job.id },
      data: {
        status: "PENDING",
        lockedAt: null,
        retryCount: attempt,
        nextRetryAt: new Date(Date.now() + delay),
        lastError: message.slice(0, 2000),
      },
    });
    return "RETRY";
  }

  // ---------------------------------------------------------------------------
  // 3. Dọn dẹp định kỳ
  // ---------------------------------------------------------------------------

  private async housekeeping(): Promise<void> {
    const now = new Date();
    // Consent hết hạn → hủy ngay khóa chia sẻ (SPEC §3.2 bước 5).
    await this.prisma.wrappedKey.deleteMany({ where: { keyType: "SHARED", expiresAt: { lt: now } } });
    await this.prisma.emergencyRequest.updateMany({
      where: { status: "APPROVED", expiresAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    await this.prisma.emergencyRequest.updateMany({
      where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - 60 * 60_000) } },
      data: { status: "EXPIRED" },
    });
  }
}
