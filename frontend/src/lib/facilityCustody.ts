import { ApiError } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { SelfUser } from "@/lib/api/types";
import { generateFacilityKeyPair, openFacilityKey, sealFacilityKey, type FacilityKeyGrant } from "@/lib/crypto/facilityKey";
import type { UnlockedKeys } from "@/lib/session/SessionProvider";

/**
 * Quản lý bệnh viện lấy khóa lưu trữ hồ sơ của bệnh viện (PKCS#8, chỉ trong bộ nhớ) để giao cho bác sĩ.
 * Lần đầu (bệnh viện chưa có khóa): sinh cặp khóa ngay trên máy này và tự giao một phần cho chính mình.
 */
export async function facilityPrivateKeyForManager(user: SelfUser, keys: UnlockedKeys): Promise<string> {
  let info = await api.getFacilityKey();
  if (!info.publicKey) {
    if (!user.rsaPublicKey) throw new Error("Tài khoản quản lý chưa có khóa bảo mật. Vui lòng liên hệ Sở Y tế.");
    const pair = await generateFacilityKeyPair();
    try {
      await api.setupFacilityKey(pair.publicKey, await sealFacilityKey(pair.privateKey, user.rsaPublicKey));
      return pair.privateKey;
    } catch (e) {
      // Một phiên khác vừa thiết lập trước → dùng khóa đã có.
      if (!(e instanceof ApiError && e.code === "FACILITY_KEY_EXISTS")) throw e;
      info = await api.getFacilityKey();
    }
  }
  if (!info.grant) throw new Error("Tài khoản của bạn chưa được giao khóa lưu trữ hồ sơ của bệnh viện.");
  return openFacilityKey(keys.rsaPrivateKey, info.grant);
}

/** Giao khóa lưu trữ của bệnh viện cho một bác sĩ (bọc bằng khóa công khai của bác sĩ). */
export async function grantForDoctor(user: SelfUser, keys: UnlockedKeys, doctorPublicKey: string): Promise<FacilityKeyGrant> {
  return sealFacilityKey(await facilityPrivateKeyForManager(user, keys), doctorPublicKey);
}
