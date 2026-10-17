import { ZeroHash, id } from "ethers";

/** Vai trò người dùng ở tầng ứng dụng (bảng `users.role`, SPEC §6). */
export const UserRole = {
  ADMIN: "ADMIN",
  FACILITY_ADMIN: "FACILITY_ADMIN",
  DOCTOR: "DOCTOR",
  PATIENT: "PATIENT",
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const USER_ROLES = Object.values(UserRole) as UserRole[];

export const USER_ROLE_LABELS_VI: Readonly<Record<UserRole, string>> = {
  ADMIN: "Sở Y tế",
  FACILITY_ADMIN: "Quản trị cơ sở y tế",
  DOCTOR: "Bác sĩ",
  PATIENT: "Bệnh nhân",
};

/**
 * Định danh vai trò on-chain (OpenZeppelin AccessControl): `bytes32 = keccak256("<ROLE_NAME>")`,
 * riêng `DEFAULT_ADMIN_ROLE = 0x00`.
 */
export const OnChainRole = {
  DEFAULT_ADMIN_ROLE: ZeroHash,
  FACILITY_ADMIN_ROLE: id("FACILITY_ADMIN_ROLE"),
  DOCTOR_ROLE: id("DOCTOR_ROLE"),
  RELAYER_ROLE: id("RELAYER_ROLE"),
} as const;

export type OnChainRoleName = keyof typeof OnChainRole;
