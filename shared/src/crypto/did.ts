import { hexlify, keccak256, randomBytes, solidityPacked } from "ethers";
import { PATIENT_DID_PREFIX } from "../constants/protocol";
import { isBytes32Hex } from "./hash";

/** CCCD (Căn cước công dân) gồm đúng 12 chữ số. */
export const CCCD_REGEX = /^[0-9]{12}$/;

/** Sinh muối ngẫu nhiên 32 byte cho định danh bệnh nhân. */
export function generatePatientSalt(): string {
  return hexlify(randomBytes(32));
}

/**
 * `patientDidHash = keccak256(abi.encodePacked(cccd, userSalt))` (SPEC §3.4).
 * Đây là định danh DUY NHẤT của bệnh nhân được phép xuất hiện on-chain — không lưu tên hay CCCD.
 */
export function computePatientDidHash(cccd: string, salt: string): string {
  if (!CCCD_REGEX.test(cccd)) {
    throw new Error("Số CCCD phải gồm đúng 12 chữ số");
  }
  if (!isBytes32Hex(salt)) {
    throw new Error("Muối định danh phải là chuỗi hex 32 byte (0x + 64 ký tự)");
  }
  return keccak256(solidityPacked(["string", "bytes32"], [cccd, salt]));
}

/** Tham chiếu FHIR `subject.reference` ẩn danh: `Patient/did:healthchain:0x...`. */
export function toPatientReference(patientDidHash: string): string {
  if (!isBytes32Hex(patientDidHash)) {
    throw new Error("patientDidHash phải là chuỗi hex 32 byte");
  }
  return `Patient/${PATIENT_DID_PREFIX}${patientDidHash.toLowerCase()}`;
}
