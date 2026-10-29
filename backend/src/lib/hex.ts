import { getAddress, hexlify, isAddress, randomBytes } from "ethers";
import { isBytes32Hex } from "@healthchain/shared/crypto";
import { z } from "zod";

/** bytes32 hex luôn lưu chữ thường để so khớp ổn định giữa DB, Merkle và on-chain. */
export function normalizeBytes32(value: string): string {
  if (!isBytes32Hex(value)) throw new Error("Giá trị phải là hex 32 byte");
  return value.toLowerCase();
}

export function randomBytes32(): string {
  return hexlify(randomBytes(32));
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || !isAddress(a) || !isAddress(b)) return false;
  return getAddress(a) === getAddress(b);
}

export const Bytes32Schema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, { error: "Phải là chuỗi hex 32 byte (0x + 64 ký tự)" })
  .transform((v) => v.toLowerCase());

export const AddressSchema = z
  .string()
  .refine((v) => isAddress(v), { error: "Địa chỉ ví không hợp lệ" })
  .transform((v) => getAddress(v));

export const SignatureSchema = z.string().regex(/^0x[0-9a-fA-F]{130}$/, { error: "Chữ ký số không hợp lệ" });

export const SignedTxSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]+$/, { error: "Giao dịch đã ký không hợp lệ" })
  .max(20_000);

/** Base64 chuẩn (có padding). `maxBytes` là giới hạn sau khi giải mã. */
export function base64Schema(maxBytes: number, minBytes = 1) {
  return z
    .string()
    .max(Math.ceil((maxBytes * 4) / 3) + 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, { error: "Dữ liệu phải ở dạng base64" })
    .refine(
      (v) => {
        const len = Buffer.from(v, "base64").length;
        return len >= minBytes && len <= maxBytes;
      },
      { error: `Kích thước dữ liệu không hợp lệ (${minBytes}–${maxBytes} byte)` },
    );
}

export const UuidSchema = z.uuid({ error: "Mã định danh không hợp lệ" });
