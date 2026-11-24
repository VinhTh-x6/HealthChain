-- Break-Glass "mở ngay, trực lãnh đạo xác nhận sau": bỏ trạng thái chờ duyệt, thêm trạng thái xác nhận sau
-- và mã lý do chọn nhanh. Giữ dữ liệu cũ: người duyệt cũ → người xác nhận, ca đã duyệt → CONFIRMED.

-- CreateEnum
CREATE TYPE "EmergencyReviewStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- DropForeignKey
ALTER TABLE "emergency_requests" DROP CONSTRAINT "emergency_requests_approver_doctor_id_fkey";

-- DropIndex
DROP INDEX "emergency_requests_facility_id_status_idx";

-- Rename (giữ dữ liệu)
ALTER TABLE "emergency_requests" RENAME COLUMN "approver_doctor_id" TO "reviewer_doctor_id";
ALTER TABLE "emergency_requests" RENAME COLUMN "approved_at" TO "reviewed_at";
ALTER TABLE "emergency_requests" RENAME COLUMN "approve_tx_hash" TO "review_tx_hash";

-- AlterTable
ALTER TABLE "emergency_requests"
ADD COLUMN     "reason_code" TEXT NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "review_status" "EmergencyReviewStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "emergency_requests" ALTER COLUMN "reason_code" DROP DEFAULT;

UPDATE "emergency_requests" SET "review_status" = 'CONFIRMED' WHERE "reviewed_at" IS NOT NULL;
-- Yêu cầu cũ chưa từng được duyệt thì chưa bao giờ mở được quyền xem.
UPDATE "emergency_requests" SET "expires_at" = "created_at" WHERE "expires_at" IS NULL;
ALTER TABLE "emergency_requests" ALTER COLUMN "expires_at" SET NOT NULL;

ALTER TABLE "emergency_requests" DROP COLUMN "status";

-- DropEnum
DROP TYPE "EmergencyStatus";

-- CreateIndex
CREATE INDEX "emergency_requests_facility_id_review_status_idx" ON "emergency_requests"("facility_id", "review_status");

-- AddForeignKey
ALTER TABLE "emergency_requests" ADD CONSTRAINT "emergency_requests_reviewer_doctor_id_fkey" FOREIGN KEY ("reviewer_doctor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
