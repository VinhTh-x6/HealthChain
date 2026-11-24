-- Khóa lưu trữ của cơ sở y tế: hồ sơ lập tại cơ sở được bọc DEK thêm một bản cho cơ sở,
-- khóa bí mật của cơ sở giao riêng cho từng thành viên đang làm việc.

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN "rsa_public_key" TEXT;

-- AlterTable
ALTER TABLE "health_records" ADD COLUMN "facility_wrapped_dek" TEXT;

-- CreateTable
CREATE TABLE "facility_key_grants" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facility_key_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "facility_key_grants_user_id_idx" ON "facility_key_grants"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "facility_key_grants_facility_id_user_id_key" ON "facility_key_grants"("facility_id", "user_id");

-- AddForeignKey
ALTER TABLE "facility_key_grants" ADD CONSTRAINT "facility_key_grants_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facility_key_grants" ADD CONSTRAINT "facility_key_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
