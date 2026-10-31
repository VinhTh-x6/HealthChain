import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

export type { PrismaClient };
export type DbClient = PrismaClient;

/**
 * Phiên PostgreSQL luôn chạy ở múi giờ UTC: Prisma lưu `DateTime` vào cột `timestamp` (không múi giờ) theo UTC,
 * nên `now()` / `CURRENT_TIMESTAMP` trong SQL thô phải cùng hệ quy chiếu (docker-compose đặt PGTZ=Asia/Ho_Chi_Minh).
 */
export const PG_SESSION_OPTIONS = "-c TimeZone=UTC";

export function createPrismaClient(databaseUrl: string, poolSize = 20): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl, max: poolSize, options: PG_SESSION_OPTIONS });
  return new PrismaClient({ adapter });
}
