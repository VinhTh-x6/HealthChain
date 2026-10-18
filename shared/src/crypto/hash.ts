import { keccak256, sha256, toUtf8Bytes } from "ethers";
import { canonicalize } from "./canonicalJson";

/** Chuỗi đầu vào được hiểu là văn bản UTF-8 (KHÔNG phải chuỗi hex). */
function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? toUtf8Bytes(data) : data;
}

/** SHA-256 → chuỗi hex `0x` + 64 ký tự (bytes32). */
export function sha256Hex(data: Uint8Array | string): string {
  return sha256(toBytes(data));
}

/** Keccak-256 (chuẩn Ethereum) → chuỗi hex `0x` + 64 ký tự (bytes32). */
export function keccak256Hex(data: Uint8Array | string): string {
  return keccak256(toBytes(data));
}

/** `dataHash = SHA-256(canonicalJson(value))` — dấu vân tay toàn vẹn của hồ sơ, được neo lên Blockchain. */
export function hashCanonical(value: unknown): string {
  return sha256Hex(canonicalize(value));
}

export const BYTES32_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;

export function isBytes32Hex(value: unknown): value is string {
  return typeof value === "string" && BYTES32_HEX_REGEX.test(value);
}
