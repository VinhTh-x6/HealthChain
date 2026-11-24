import type { Consent, Facility, User } from "../generated/prisma/client";
import { toDateOnly } from "./schemas";

type UserWithFacility = User & { facility?: Pick<Facility, "id" | "name" | "facilityCode"> | null };

/** Thông tin người dùng trả về cho chính họ (kèm gói khóa đã mã hóa để mở khóa trên thiết bị). */
export function selfUserDto(user: UserWithFacility) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    birthDate: toDateOnly(user.birthDate),
    gender: user.gender,
    facility: user.facility ? { id: user.facility.id, name: user.facility.name, code: user.facility.facilityCode } : null,
    walletAddress: user.walletAddress,
    patientDidHash: user.patientDidHash,
    rsaPublicKey: user.rsaPublicKey,
    encryptedKeyBundle: user.encryptedKeyBundle,
    onChainStatus: user.onChainStatus,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

/** Thông tin công khai (danh bạ) — không có gói khóa. */
export function publicUserDto(user: UserWithFacility) {
  return {
    id: user.id,
    role: user.role,
    fullName: user.fullName,
    facility: user.facility ? { id: user.facility.id, name: user.facility.name, code: user.facility.facilityCode } : null,
    walletAddress: user.walletAddress,
    rsaPublicKey: user.rsaPublicKey,
    isActive: user.isActive,
  };
}

export type ConsentStatus = "PENDING" | "ACTIVE" | "EXPIRED" | "REVOKED" | "FAILED";

export function consentStatus(consent: Pick<Consent, "revoked" | "onChainStatus" | "expiresAt">, now = new Date()): ConsentStatus {
  if (consent.revoked) return "REVOKED";
  if (consent.onChainStatus === "FAILED") return "FAILED";
  if (consent.expiresAt <= now) return "EXPIRED";
  if (consent.onChainStatus === "PENDING") return "PENDING";
  return "ACTIVE";
}
