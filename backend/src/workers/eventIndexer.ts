import { decodeBytes32String, getAddress, type Log, type LogDescription } from "ethers";
import type { ChainContext } from "../chain/registry";
import type { AccessType, Prisma, PrismaClient } from "../generated/prisma/client";
import { createLogger, errorMeta } from "../lib/logger";

export interface EventIndexerOptions {
  pollIntervalMs: number;
  confirmations: number;
  blockRange: number;
}

export interface IndexerRunResult {
  fromBlock: number | null;
  toBlock: number | null;
  events: number;
  auditLogs: number;
}

/** Thứ tự khớp `AccessType` của hợp đồng (`logAccess(..., uint8 accessType)`). */
const ACCESS_TYPES: AccessType[] = ["NORMAL", "EMERGENCY", "SHREDDED", "CONSENT_GRANTED", "CONSENT_REVOKED"];

interface ParsedEvent {
  log: Log;
  event: LogDescription;
}

interface Identity {
  name: string;
  facilityName: string | null;
  userId: string;
}

/**
 * Event Indexer: đồng bộ sự kiện của HealthChainRegistry vào PostgreSQL để đọc nhanh.
 *  - `AccessLogged`, `ConsentGranted`, `ConsentRevoked`, `RecordShredded`, `EmergencyAccessOpened` → `audit_logs`
 *    (idempotent theo `(txHash, logIndex)`; tên người truy cập/cơ sở tra từ bảng users — không có PHI on-chain).
 *  - Đồng bộ thêm trạng thái consent, ca cấp cứu, lô Merkle, bác sĩ nghỉ việc / bị thu hồi giấy phép, cơ sở bị đình chỉ.
 *  - Con trỏ block lưu trong `chain_sync_state`, cập nhật CÙNG transaction với dữ liệu → không mất/không trùng sự kiện.
 */
export class EventIndexer {
  private readonly log = createLogger("event-indexer");
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticking: Promise<void> | null = null;

  constructor(
    private readonly deps: { prisma: PrismaClient; chain: ChainContext; options: EventIndexerOptions },
  ) {}

  get cursorId(): string {
    return `registry:${this.deps.chain.chainId}:${this.deps.chain.address.toLowerCase()}`;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.log.info("Event Indexer đã chạy", { registry: this.deps.chain.address, fromBlock: this.deps.chain.deployBlock });
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.ticking;
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async tick(): Promise<void> {
    this.ticking = this.runOnce()
      .then(() => undefined)
      .catch((error: unknown) => this.log.error("Chu kỳ indexer thất bại", errorMeta(error)));
    await this.ticking;
    this.ticking = null;
    this.schedule(this.deps.options.pollIntervalMs);
  }

  /** Đồng bộ tới block mới nhất (trừ số xác nhận) theo từng khoảng `blockRange`. */
  async runOnce(): Promise<IndexerRunResult> {
    const { prisma, chain, options } = this.deps;
    const result: IndexerRunResult = { fromBlock: null, toBlock: null, events: 0, auditLogs: 0 };
    const latest = (await chain.provider.getBlockNumber()) - options.confirmations;
    const state = await prisma.chainSyncState.findUnique({ where: { id: this.cursorId } });
    let from = (state?.lastBlock ?? chain.deployBlock - 1) + 1;

    for (let round = 0; round < 50 && from <= latest; round++) {
      const to = Math.min(latest, from + options.blockRange - 1);
      const logs = await chain.provider.getLogs({ address: chain.address, fromBlock: from, toBlock: to });
      const parsed: ParsedEvent[] = [];
      for (const log of logs) {
        try {
          const event = chain.iface.parseLog(log);
          if (event) parsed.push({ log, event });
        } catch {
          // Sự kiện không thuộc ABI (vd Upgraded của proxy) → bỏ qua.
        }
      }
      const timestamps = await this.blockTimestamps(parsed);
      const identities = await this.identities(parsed);

      await prisma.$transaction(
        async (tx) => {
          for (const item of parsed) {
            if (await this.handle(tx, item, timestamps, identities)) result.auditLogs++;
          }
          await tx.chainSyncState.upsert({
            where: { id: this.cursorId },
            create: { id: this.cursorId, chainId: Number(chain.chainId), contract: chain.address, lastBlock: to },
            update: { lastBlock: to },
          });
        },
        { timeout: 60_000 },
      );
      result.fromBlock ??= from;
      result.toBlock = to;
      result.events += parsed.length;
      from = to + 1;
    }
    if (result.events > 0) this.log.debug("Đã đồng bộ sự kiện", { ...result });
    return result;
  }

  private async blockTimestamps(parsed: ParsedEvent[]): Promise<Map<number, Date>> {
    const map = new Map<number, Date>();
    for (const blockNumber of new Set(parsed.map((p) => p.log.blockNumber))) {
      const block = await this.deps.chain.provider.getBlock(blockNumber);
      map.set(blockNumber, new Date((block?.timestamp ?? Math.floor(Date.now() / 1000)) * 1000));
    }
    return map;
  }

  /** Tra tên hiển thị của các ví xuất hiện trong sự kiện (off-chain). */
  private async identities(parsed: ParsedEvent[]): Promise<Map<string, Identity>> {
    const wallets = new Set<string>();
    for (const { event } of parsed) {
      for (const key of ["accessor", "doctor", "requester", "approver", "shreddedBy"]) {
        try {
          const value = event.args.getValue(key) as unknown;
          if (typeof value === "string") wallets.add(getAddress(value));
        } catch {
          // sự kiện không có trường này
        }
      }
    }
    if (wallets.size === 0) return new Map();
    const users = await this.deps.prisma.user.findMany({
      where: { walletAddress: { in: [...wallets] } },
      select: { id: true, fullName: true, walletAddress: true, facility: { select: { name: true } } },
    });
    return new Map(
      users.map((u) => [u.walletAddress!.toLowerCase(), { name: u.fullName, facilityName: u.facility?.name ?? null, userId: u.id }]),
    );
  }

  /**
   * Đồng bộ trạng thái bác sĩ theo trạng thái on-chain HIỆN TẠI (không theo sự kiện cũ): bác sĩ nghỉ việc ở viện A rồi
   * được viện B tiếp nhận thì sự kiện `DoctorEmploymentEnded` cũ không được khóa nhầm tài khoản đang làm việc.
   */
  private async syncDoctorStatus(tx: Prisma.TransactionClient, wallet: string): Promise<void> {
    const user = await tx.user.findUnique({ where: { walletAddress: wallet }, select: { id: true } });
    if (!user) return;
    const registry = this.deps.chain.registry;
    const [doctor, licenseRevoked] = await Promise.all([
      registry.getFunction("doctors").staticCall(wallet) as Promise<{ active: boolean }>,
      registry.getFunction("isLicenseRevoked").staticCall(wallet) as Promise<boolean>,
    ]);
    if (doctor.active) return;
    await tx.user.update({ where: { id: user.id }, data: { isActive: false, ...(licenseRevoked ? { licenseRevoked: true } : {}) } });
    await tx.facility.updateMany({ where: { dutyLeaderId: user.id }, data: { dutyLeaderId: null } });
    await tx.consent.updateMany({ where: { doctorId: user.id, revoked: false }, data: { revoked: true, revokedAt: new Date() } });
    await tx.wrappedKey.deleteMany({ where: { recipientUserId: user.id, keyType: "SHARED" } });
  }

  private async handle(
    tx: Prisma.TransactionClient,
    { log, event }: ParsedEvent,
    timestamps: Map<number, Date>,
    identities: Map<string, Identity>,
  ): Promise<boolean> {
    const txHash = log.transactionHash;
    const blockTime = timestamps.get(log.blockNumber) ?? new Date();
    const arg = <T>(name: string) => event.args.getValue(name) as T;

    const audit = async (entry: { recordId: string | null; patientDidHash: string; accessor: string; accessType: AccessType; timestamp?: Date }) => {
      const who = identities.get(entry.accessor.toLowerCase());
      await tx.auditLog.upsert({
        where: { txHash_logIndex: { txHash, logIndex: log.index } },
        create: {
          recordId: entry.recordId?.toLowerCase() ?? null,
          patientDidHash: entry.patientDidHash.toLowerCase(),
          accessorAddress: getAddress(entry.accessor),
          accessorName: who?.name ?? null,
          facilityName: who?.facilityName ?? null,
          accessType: entry.accessType,
          txHash,
          logIndex: log.index,
          blockNumber: log.blockNumber,
          timestamp: entry.timestamp ?? blockTime,
        },
        update: {},
      });
      return true;
    };

    switch (event.name) {
      case "AccessLogged": {
        const type = ACCESS_TYPES[Number(arg<bigint>("accessType"))] ?? "NORMAL";
        return audit({
          recordId: arg<string>("recordId"),
          patientDidHash: arg<string>("patientDidHash"),
          accessor: arg<string>("accessor"),
          accessType: type,
          timestamp: new Date(Number(arg<bigint>("timestamp")) * 1000),
        });
      }
      case "ConsentGranted": {
        const did = arg<string>("patientDidHash").toLowerCase();
        const doctor = getAddress(arg<string>("doctor"));
        await tx.consent.updateMany({
          where: { onChainStatus: "PENDING", patient: { patientDidHash: did }, doctor: { walletAddress: doctor } },
          data: { onChainStatus: "CONFIRMED", grantTxHash: txHash },
        });
        return audit({ recordId: null, patientDidHash: did, accessor: doctor, accessType: "CONSENT_GRANTED" });
      }
      case "ConsentRevoked": {
        const did = arg<string>("patientDidHash").toLowerCase();
        const doctor = getAddress(arg<string>("doctor"));
        await tx.consent.updateMany({
          where: { revoked: true, revokeTxHash: null, patient: { patientDidHash: did }, doctor: { walletAddress: doctor } },
          data: { revokeTxHash: txHash },
        });
        return audit({ recordId: null, patientDidHash: did, accessor: doctor, accessType: "CONSENT_REVOKED" });
      }
      case "RecordShredded": {
        // Quản lý bệnh viện lưu trữ tiêu hủy (Luật KCB 2023) — sự kiện không mang patientDidHash, tra từ hồ sơ off-chain.
        const recordId = arg<string>("recordId").toLowerCase();
        const shreddedBy = getAddress(arg<string>("shreddedBy"));
        await tx.healthRecord.updateMany({ where: { id: recordId, shredTxHash: null }, data: { shredTxHash: txHash } });
        const record = await tx.healthRecord.findUnique({
          where: { id: recordId },
          select: { patient: { select: { patientDidHash: true } } },
        });
        const did = record?.patient.patientDidHash;
        if (!did) return false;
        return audit({ recordId, patientDidHash: did, accessor: shreddedBy, accessType: "SHREDDED" });
      }
      case "EmergencyAccessOpened": {
        // Bác sĩ cấp cứu mở Gói sinh tồn — quyền 2 giờ có hiệu lực ngay trong giao dịch này.
        const requestId = arg<string>("requestId").toLowerCase();
        const did = arg<string>("patientDidHash").toLowerCase();
        const requester = getAddress(arg<string>("requester"));
        await tx.emergencyRequest.updateMany({
          where: { id: requestId, txHash: null },
          data: { txHash, expiresAt: new Date(Number(arg<bigint>("expiresAt")) * 1000) },
        });
        return audit({ recordId: null, patientDidHash: did, accessor: requester, accessType: "EMERGENCY" });
      }
      case "EmergencyAccessReviewed": {
        // Trực lãnh đạo xác nhận sau; "không xác nhận" đóng quyền xem ngay (khớp hợp đồng).
        const requestId = arg<string>("requestId").toLowerCase();
        const confirmed = arg<boolean>("confirmed");
        const reviewer = identities.get(arg<string>("reviewer").toLowerCase());
        await tx.emergencyRequest.updateMany({
          where: { id: requestId, reviewStatus: "PENDING" },
          data: {
            reviewStatus: confirmed ? "CONFIRMED" : "REJECTED",
            reviewedAt: blockTime,
            reviewTxHash: txHash,
            ...(reviewer ? { reviewerDoctorId: reviewer.userId } : {}),
          },
        });
        if (!confirmed) {
          await tx.emergencyRequest.updateMany({
            where: { id: requestId, expiresAt: { gt: blockTime } },
            data: { expiresAt: blockTime },
          });
        }
        return false;
      }
      case "MerkleBatchAnchored": {
        await tx.merkleBatch.updateMany({
          where: { id: arg<bigint>("batchId"), blockNumber: null },
          data: { blockNumber: log.blockNumber },
        });
        return false;
      }
      case "DoctorEmploymentEnded":
      case "DoctorRevoked": {
        await this.syncDoctorStatus(tx, getAddress(arg<string>("doctor")));
        return false;
      }
      case "FacilityStatusChanged": {
        let code: string;
        try {
          code = decodeBytes32String(arg<string>("facilityCode"));
        } catch {
          return false;
        }
        await tx.facility.updateMany({ where: { facilityCode: code }, data: { isActive: arg<boolean>("active") } });
        return false;
      }
      default:
        return false;
    }
  }
}
