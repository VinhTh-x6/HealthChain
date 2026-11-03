import { z } from "zod";
import { isValidRsaPublicKey } from "../lib/serverCrypto";
import { base64Schema } from "../lib/hex";

/** Kích thước tối đa (byte) của ciphertext bệnh án / tệp đính kèm sau khi giải mã base64. */
export const MAX_RECORD_CIPHERTEXT_BYTES = 2 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export const PasswordSchema = z.string().min(8, { error: "Mật khẩu tối thiểu 8 ký tự" }).max(128);
export const EmailSchema = z.email({ error: "Email không hợp lệ" }).max(254).transform((v) => v.toLowerCase());
export const FullNameSchema = z.string().trim().min(2).max(120);

export const RsaPublicKeySchema = z
  .string()
  .max(2000)
  .refine(isValidRsaPublicKey, { error: "Khóa công khai RSA-OAEP không hợp lệ (SPKI DER base64, ≥ 2048 bit)" });

/** RSA-OAEP 2048..4096 → ciphertext 256..512 byte. */
export const WrappedDekSchema = base64Schema(512, 256);

/**
 * Gói khóa bí mật đã mã hóa phía client (định dạng v1):
 *  - `iv` + `ciphertext`: AES-256-GCM(Master Key, JSON{ rsaPrivateKeyPkcs8, ecdsaPrivateKey }).
 *  - `passwordWrap` (tùy chọn, dành cho bác sĩ/QTV): Master Key bọc bằng khóa dẫn xuất PBKDF2 từ mật khẩu.
 * Backend chỉ lưu nguyên khối, không giải mã được.
 */
export const KeyBundleSchema = z.strictObject({
  v: z.literal(1),
  cipher: z.literal("AES-256-GCM"),
  iv: base64Schema(12, 12),
  ciphertext: base64Schema(16 * 1024, 32),
  passwordWrap: z
    .strictObject({
      kdf: z.literal("PBKDF2-SHA256"),
      iterations: z.number().int().min(100_000).max(10_000_000),
      salt: base64Schema(64, 16),
      iv: base64Schema(12, 12),
      wrappedMasterKey: base64Schema(64, 32),
    })
    .optional(),
});
export type KeyBundle = z.infer<typeof KeyBundleSchema>;
