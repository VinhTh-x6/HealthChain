import type { RegistryReader } from "../chain/registry";

export type DoctorAccessMode = "CREATOR" | "CONSENT" | "EMERGENCY";

/**
 * Kiểm tra quyền của bác sĩ trên Smart Contract (có cache trong phạm vi 1 request).
 *  - Hồ sơ do chính bác sĩ tạo: yêu cầu bác sĩ còn hành nghề (`isActiveDoctor`, gồm cả cơ sở còn hoạt động).
 *  - Hồ sơ được chia sẻ: BẮT BUỘC `hasAccess(patientDidHash, wallet, categoryBitmask)` — kiểm tra đồng thời
 *    danh mục, thời hạn, trạng thái thu hồi consent và chứng chỉ bác sĩ.
 */
export function createDoctorAccessChecker(reader: RegistryReader, wallet: string) {
  let active: Promise<boolean> | null = null;
  const cache = new Map<string, Promise<{ allowed: boolean; mode: number }>>();

  return {
    isActive(): Promise<boolean> {
      active ??= reader.isActiveDoctor(wallet);
      return active;
    },
    hasAccess(patientDidHash: string, categoryBitmask: number) {
      const key = `${patientDidHash}:${categoryBitmask}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = reader.hasAccess(patientDidHash, wallet, categoryBitmask);
        cache.set(key, pending);
      }
      return pending;
    },
  };
}
