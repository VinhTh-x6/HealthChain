-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'FACILITY_ADMIN', 'DOCTOR', 'PATIENT');

-- CreateEnum
CREATE TYPE "AnchorStatus" AS ENUM ('PENDING_ANCHOR', 'ANCHORED', 'FAILED', 'SHREDDED');

-- CreateEnum
CREATE TYPE "KeyType" AS ENUM ('PATIENT', 'CREATOR', 'SHARED');

-- CreateEnum
CREATE TYPE "ShareType" AS ENUM ('CUSTODY_MASTER', 'EMERGENCY_NODE_1', 'EMERGENCY_NODE_2');

-- CreateEnum
CREATE TYPE "EmergencyStatus" AS ENUM ('PENDING', 'APPROVED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OutboxJobType" AS ENUM ('ANCHOR_RECORD', 'GRANT_CONSENT', 'REVOKE_CONSENT', 'LOG_ACCESS', 'REGISTER_PATIENT', 'SHRED_RECORD');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ChainTxStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('SUBMITTING', 'ANCHORED', 'FAILED');

-- CreateEnum
CREATE TYPE "AccessType" AS ENUM ('NORMAL', 'EMERGENCY', 'SHREDDED', 'CONSENT_GRANTED', 'CONSENT_REVOKED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "full_name" TEXT NOT NULL,
    "cccd_hash" TEXT,
    "patient_did_hash" TEXT,
    "wallet_address" TEXT,
    "rsa_public_key" TEXT,
    "encrypted_key_bundle" JSONB,
    "facility_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "on_chain_status" "ChainTxStatus",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facilities" (
    "id" UUID NOT NULL,
    "facility_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "admin_user_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "health_records" (
    "id" TEXT NOT NULL,
    "patient_id" UUID NOT NULL,
    "creator_doctor_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "category_bitmask" INTEGER NOT NULL,
    "fhir_resource_type" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "previous_record_id" TEXT,
    "previous_record_hash" TEXT,
    "amendment_reason" TEXT,
    "ciphertext" TEXT,
    "iv" TEXT,
    "attachment_path" TEXT,
    "data_hash" TEXT NOT NULL,
    "doctor_signature" TEXT NOT NULL,
    "anchor_status" "AnchorStatus" NOT NULL DEFAULT 'PENDING_ANCHOR',
    "merkle_batch_id" BIGINT,
    "merkle_proof" JSONB,
    "tx_hash" TEXT,
    "shredded_at" TIMESTAMP(3),
    "shred_tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "health_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrapped_keys" (
    "id" UUID NOT NULL,
    "record_id" TEXT NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "consent_id" UUID,
    "wrapped_dek" TEXT NOT NULL,
    "key_type" "KeyType" NOT NULL,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wrapped_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_recovery_shares" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "share_type" "ShareType" NOT NULL,
    "share_index" INTEGER NOT NULL,
    "encrypted_share" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_recovery_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "category_bitmask" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked" BOOLEAN NOT NULL DEFAULT false,
    "revoked_at" TIMESTAMP(3),
    "on_chain_status" "ChainTxStatus" NOT NULL DEFAULT 'PENDING',
    "grant_tx_hash" TEXT,
    "revoke_tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_requests" (
    "id" TEXT NOT NULL,
    "patient_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "requester_doctor_id" UUID NOT NULL,
    "approver_doctor_id" UUID,
    "reason" TEXT NOT NULL,
    "reason_hash" TEXT NOT NULL,
    "status" "EmergencyStatus" NOT NULL DEFAULT 'PENDING',
    "approved_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "audited" BOOLEAN NOT NULL DEFAULT false,
    "audit_note" TEXT,
    "audited_at" TIMESTAMP(3),
    "audit_tx_hash" TEXT,
    "tx_hash" TEXT,
    "approve_tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emergency_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_jobs" (
    "id" BIGSERIAL NOT NULL,
    "job_type" "OutboxJobType" NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "signer" TEXT,
    "locked_at" TIMESTAMP(3),
    "tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merkle_batches" (
    "id" BIGINT NOT NULL,
    "merkle_root" TEXT NOT NULL,
    "record_count" INTEGER NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'SUBMITTING',
    "tx_hash" TEXT,
    "block_number" INTEGER,
    "anchored_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merkle_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "record_id" TEXT,
    "patient_did_hash" TEXT NOT NULL,
    "accessor_address" TEXT NOT NULL,
    "accessor_name" TEXT,
    "facility_name" TEXT,
    "access_type" "AccessType" NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "log_index" INTEGER NOT NULL,
    "block_number" INTEGER NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chain_sync_state" (
    "id" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "contract" TEXT NOT NULL,
    "last_block" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chain_sync_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_cccd_hash_key" ON "users"("cccd_hash");

-- CreateIndex
CREATE UNIQUE INDEX "users_patient_did_hash_key" ON "users"("patient_did_hash");

-- CreateIndex
CREATE UNIQUE INDEX "users_wallet_address_key" ON "users"("wallet_address");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_facility_id_idx" ON "users"("facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_facility_code_key" ON "facilities"("facility_code");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_admin_user_id_key" ON "facilities"("admin_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "health_records_previous_record_id_key" ON "health_records"("previous_record_id");

-- CreateIndex
CREATE INDEX "health_records_patient_id_idx" ON "health_records"("patient_id");

-- CreateIndex
CREATE INDEX "health_records_creator_doctor_id_idx" ON "health_records"("creator_doctor_id");

-- CreateIndex
CREATE INDEX "health_records_anchor_status_idx" ON "health_records"("anchor_status");

-- CreateIndex
CREATE INDEX "wrapped_keys_recipient_user_id_idx" ON "wrapped_keys"("recipient_user_id");

-- CreateIndex
CREATE INDEX "wrapped_keys_consent_id_idx" ON "wrapped_keys"("consent_id");

-- CreateIndex
CREATE UNIQUE INDEX "wrapped_keys_record_id_recipient_user_id_key_type_key" ON "wrapped_keys"("record_id", "recipient_user_id", "key_type");

-- CreateIndex
CREATE UNIQUE INDEX "key_recovery_shares_patient_id_share_type_key" ON "key_recovery_shares"("patient_id", "share_type");

-- CreateIndex
CREATE INDEX "consents_patient_id_idx" ON "consents"("patient_id");

-- CreateIndex
CREATE INDEX "consents_doctor_id_idx" ON "consents"("doctor_id");

-- CreateIndex
CREATE INDEX "emergency_requests_patient_id_idx" ON "emergency_requests"("patient_id");

-- CreateIndex
CREATE INDEX "emergency_requests_facility_id_status_idx" ON "emergency_requests"("facility_id", "status");

-- CreateIndex
CREATE INDEX "outbox_jobs_status_job_type_next_retry_at_idx" ON "outbox_jobs"("status", "job_type", "next_retry_at");

-- CreateIndex
CREATE INDEX "outbox_jobs_signer_status_idx" ON "outbox_jobs"("signer", "status");

-- CreateIndex
CREATE INDEX "audit_logs_patient_did_hash_timestamp_idx" ON "audit_logs"("patient_did_hash", "timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "audit_logs_tx_hash_log_index_key" ON "audit_logs"("tx_hash", "log_index");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_creator_doctor_id_fkey" FOREIGN KEY ("creator_doctor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_previous_record_id_fkey" FOREIGN KEY ("previous_record_id") REFERENCES "health_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_merkle_batch_id_fkey" FOREIGN KEY ("merkle_batch_id") REFERENCES "merkle_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapped_keys" ADD CONSTRAINT "wrapped_keys_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "health_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapped_keys" ADD CONSTRAINT "wrapped_keys_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapped_keys" ADD CONSTRAINT "wrapped_keys_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "consents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_recovery_shares" ADD CONSTRAINT "key_recovery_shares_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_requests" ADD CONSTRAINT "emergency_requests_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_requests" ADD CONSTRAINT "emergency_requests_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_requests" ADD CONSTRAINT "emergency_requests_requester_doctor_id_fkey" FOREIGN KEY ("requester_doctor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_requests" ADD CONSTRAINT "emergency_requests_approver_doctor_id_fkey" FOREIGN KEY ("approver_doctor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
