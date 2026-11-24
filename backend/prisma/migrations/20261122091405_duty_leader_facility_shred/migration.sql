-- Luật KCB 2023: phân công bác sĩ trực lãnh đạo (duyệt cấp cứu) + tiêu hủy hồ sơ do QTV cơ sở lưu trữ thực hiện kèm lý do.
-- Bệnh nhân không còn tự tiêu hủy qua Relayer → bỏ loại job SHRED_RECORD (dọn job cũ nếu còn trước khi đổi kiểu enum).
DELETE FROM "outbox_jobs" WHERE "job_type" = 'SHRED_RECORD';
-- AlterEnum
BEGIN;
CREATE TYPE "OutboxJobType_new" AS ENUM ('ANCHOR_RECORD', 'GRANT_CONSENT', 'REVOKE_CONSENT', 'LOG_ACCESS', 'REGISTER_PATIENT');
ALTER TABLE "outbox_jobs" ALTER COLUMN "job_type" TYPE "OutboxJobType_new" USING ("job_type"::text::"OutboxJobType_new");
ALTER TYPE "OutboxJobType" RENAME TO "OutboxJobType_old";
ALTER TYPE "OutboxJobType_new" RENAME TO "OutboxJobType";
DROP TYPE "OutboxJobType_old";
COMMIT;

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "duty_leader_id" UUID;

-- AlterTable
ALTER TABLE "health_records" ADD COLUMN     "shred_note" TEXT,
ADD COLUMN     "shred_reason" TEXT,
ADD COLUMN     "shredded_by_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "facilities_duty_leader_id_key" ON "facilities"("duty_leader_id");

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_duty_leader_id_fkey" FOREIGN KEY ("duty_leader_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_shredded_by_id_fkey" FOREIGN KEY ("shredded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

