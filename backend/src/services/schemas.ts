import { z } from "zod";
import { isValidRsaPublicKey } from "../lib/serverCrypto";
import { base64Schema } from "../lib/hex";

/** Kích thước tối đa (byte) của ciphertext bệnh án / tệp đính kèm sau khi giải mã base64. */
export const MAX_RECORD_CIPHERTEXT_BYTES = 2 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export const PasswordSchema = z.string().min(8, { error: "Mật khẩu tối thiểu 8 ký tự" }).max(128);
export const EmailSchema = z.email({ error: "Email không hợp lệ" }).max(254).transform((v) => v.toLowerCase());
export const FullNameSchema = z.string().trim().min(2).max(120);

/** Ngày sinh `yyyy-mm-dd`: từ 1900-01-01 đến hôm nay (giờ UTC, dư 1 ngày cho múi giờ Việt Nam). */
export const BirthDateSchema = z.iso
  .date({ error: "Ngày sinh phải có dạng yyyy-mm-dd" })
  .refine((d) => d >= "1900-01-01" && new Date(`${d}T00:00:00Z`).getTime() <= Date.now() + 86_400_000, {
    error: "Ngày sinh không hợp lệ",
  });

export const GenderSchema = z.enum(["MALE", "FEMALE", "OTHER"], { error: "Giới tính phải là MALE, FEMALE hoặc OTHER" });

/** Cột DATE của PostgreSQL → `yyyy-mm-dd` (Prisma trả về Date lúc 00:00 UTC). */
export const toDateOnly = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);

export const RsaPublicKeySchema = z
  .string()
  .max(2000)
  .refine(isValidRsaPublicKey, { error: "Khóa công khai RSA-OAEP không hợp lệ (SPKI DER base64, ≥ 2048 bit)" });

/** RSA-OAEP 2048..4096 → ciphertext 256..512 byte. */
export const WrappedDekSchema = base64Schema(512, 256);

/**
 * Khóa bí mật của cơ sở giao cho một thành viên: `ciphertext` = AES-256-GCM(K, PKCS#8 của khóa cơ sở),
 * `wrappedKey` = K bọc RSA-OAEP bằng khóa công khai của thành viên. Máy chủ chỉ lưu, không mở được.
 */
export const FacilityKeyGrantSchema = z.strictObject({
  wrappedKey: WrappedDekSchema,
  iv: base64Schema(12, 12),
  // PKCS#8 RSA 2048..4096 ≈ 1.2–2.4 KB + 16 byte tag.
  ciphertext: base64Schema(4096, 600),
});
export type FacilityKeyGrantInput = z.infer<typeof FacilityKeyGrantSchema>;

/**
 * Gói khóa bí mật đã mã hóa phía client (định dạng v1):
 *  - `iv` + `ciphertext`: AES-256-GCM(Master Key, JSON{ rsaPrivateKeyPkcs8, ecdsaPrivateKey }).
 *  - `passwordWrap` (chỉ bác sĩ / quản lý / Sở Y tế): Master Key bọc bằng khóa dẫn xuất PBKDF2 từ mật khẩu.
 *  - `passwordShare` (chỉ bệnh nhân): Share 2 của Master Key bọc bằng PBKDF2(mật khẩu). Cùng Share 3 do dịch vụ
 *    lưu ký giữ → đủ 2/3 để mở khóa trên thiết bị mới chỉ bằng mật khẩu. Riêng gói này (kể cả khi lộ CSDL)
 *    không đủ mở khóa: còn cần Share 3 được niêm phong bằng khóa riêng của dịch vụ lưu ký.
 * Backend chỉ lưu nguyên khối, không giải mã được.
 */
export const PasswordShareSchema = z.strictObject({
  kdf: z.literal("PBKDF2-SHA256"),
  iterations: z.number().int().min(100_000).max(10_000_000),
  salt: base64Schema(64, 16),
  iv: base64Schema(12, 12),
  wrappedShare: base64Schema(512, 32),
});
export type PasswordShare = z.infer<typeof PasswordShareSchema>;

/** "Bằng chứng" mã QR khôi phục (`recoveryProofFromShare`) — 64 ký tự hex, một chiều. */
export const RecoveryProofSchema = z.string().regex(/^[0-9a-f]{64}$/, { error: "Mã khôi phục không hợp lệ" });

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
  passwordShare: PasswordShareSchema.optional(),
});
export type KeyBundle = z.infer<typeof KeyBundleSchema>;
