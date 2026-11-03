import type { OutboxJobType, Prisma, PrismaClient } from "../generated/prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

/** Payload của từng loại job (số lớn lưu dạng chuỗi để JSON an toàn). */
export interface OutboxPayloads {
  ANCHOR_RECORD: { recordId: string };
  REGISTER_PATIENT: { userId: string; patientDidHash: string; wallet: string };
  GRANT_CONSENT: {
    consentId: string;
    patientDidHash: string;
    patientSigner: string;
    doctorWallet: string;
    categoryBitmask: number;
    expiresAt: string;
    deadline: string;
    nonce: string;
    signature: string;
  };
  REVOKE_CONSENT: {
    consentId: string;
    patientDidHash: string;
    patientSigner: string;
    doctorWallet: string;
    deadline: string;
    nonce: string;
    signature: string;
  };
  SHRED_RECORD: { recordId: string; patientDidHash: string; deadline: string; nonce: string; signature: string };
  LOG_ACCESS: { recordId: string; patientDidHash: string; accessor: string; accessType: number };
}

export async function enqueueJob<T extends OutboxJobType>(
  db: Db,
  jobType: T,
  payload: OutboxPayloads[T],
  signer?: string,
): Promise<bigint> {
  const job = await db.outboxJob.create({
    data: { jobType, payload: payload as unknown as Prisma.InputJsonValue, signer: signer?.toLowerCase() ?? null },
    select: { id: true },
  });
  return job.id;
}

/** Cầu nối HTTP → Outbox Worker: đánh thức worker ngay khi có job mới (không chờ chu kỳ poll). */
export class OutboxNotifier {
  private listener: (() => void) | null = null;

  setListener(listener: (() => void) | null): void {
    this.listener = listener;
  }

  wake(): void {
    this.listener?.();
  }
}

/** Khóa tư vấn PostgreSQL theo phạm vi transaction (tuần tự hóa thao tác ký của cùng một bệnh nhân). */
export async function lockScope(tx: Prisma.TransactionClient, scope: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scope}))`;
}

/** Chống spam nhật ký: bỏ qua nếu cùng người đã được ghi xem cùng hồ sơ trong `windowMs`. */
export async function enqueueAccessLog(
  db: Db,
  payload: OutboxPayloads["LOG_ACCESS"],
  windowMs = 5 * 60_000,
): Promise<boolean> {
  const recent = await db.outboxJob.findFirst({
    where: {
      jobType: "LOG_ACCESS",
      createdAt: { gte: new Date(Date.now() - windowMs) },
      AND: [
        { payload: { path: ["recordId"], equals: payload.recordId } },
        { payload: { path: ["accessor"], equals: payload.accessor } },
        { payload: { path: ["accessType"], equals: payload.accessType } },
      ],
    },
    select: { id: true },
  });
  if (recent) return false;
  await enqueueJob(db, "LOG_ACCESS", payload);
  return true;
}
