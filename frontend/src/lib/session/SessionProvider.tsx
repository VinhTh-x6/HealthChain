"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Wallet } from "ethers";
import { mutate as mutateCache } from "swr";
import { ApiError, onUnauthorized, tokenStore } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { SelfUser, UserRole } from "@/lib/api/types";
import { forgetDeviceKey, loadDeviceKey, saveDeviceKey } from "@/lib/crypto/deviceVault";
import { wipe } from "@/lib/crypto/encoding";
import { isKeyBundle, openKeyBundle, unwrapMasterKeyWithPassword, unwrapShareWithPassword, type KeyBundle } from "@/lib/crypto/keyBundle";
import { recoverMasterKey } from "@/lib/crypto/recovery";
import { importRsaPrivateKey } from "@/lib/crypto/rsa";
import { openFacilityKey } from "@/lib/crypto/facilityKey";
import type { AesKeyInput } from "@/lib/crypto/aes";

/** Khóa đã mở — CHỈ tồn tại trong bộ nhớ của tab, không bao giờ gửi về máy chủ. */
export interface UnlockedKeys {
  rsaPrivateKey: CryptoKey;
  wallet: Wallet;
  /**
   * Bác sĩ: khóa lưu trữ của bệnh viện đang làm việc — `publicKey` để bọc DEK khi lập hồ sơ, `privateKey` (không
   * xuất được) để đọc hồ sơ bệnh viện lưu trữ. `privateKey` null nếu chưa được Quản lý bệnh viện giao khóa.
   */
  facility?: { publicKey: string | null; privateKey: CryptoKey | null };
}

/** Khóa dùng để mở DEK của một hồ sơ: khóa lưu trữ của bệnh viện hoặc khóa riêng của người xem. */
export function recordPrivateKey(keys: UnlockedKeys | null | undefined, record: { keyType: string | null }): CryptoKey | null {
  if (!keys) return null;
  return record.keyType === "FACILITY" ? (keys.facility?.privateKey ?? null) : keys.rsaPrivateKey;
}

async function loadFacilityKey(rsaPrivateKey: CryptoKey): Promise<UnlockedKeys["facility"]> {
  try {
    const info = await api.getFacilityKey();
    let privateKey: CryptoKey | null = null;
    if (info.grant) privateKey = await importRsaPrivateKey(await openFacilityKey(rsaPrivateKey, info.grant));
    return { publicKey: info.publicKey, privateKey };
  } catch {
    // Không chặn đăng nhập: bác sĩ vẫn làm việc với hồ sơ của mình / được chia sẻ; lập hồ sơ sẽ báo lỗi rõ ràng.
    return { publicKey: null, privateKey: null };
  }
}

export type SessionStatus = "loading" | "anonymous" | "locked" | "ready";

interface SessionContextValue {
  status: SessionStatus;
  user: SelfUser | null;
  keys: UnlockedKeys | null;
  /**
   * Đăng nhập và tự mở khóa: bác sĩ / quản lý bằng mật khẩu; bệnh nhân bằng khóa đã lưu trên thiết bị,
   * hoặc trên thiết bị mới bằng 2 mảnh lấy từ mật khẩu (Share 2 trong gói khóa + Share 3 lưu ký).
   */
  login: (email: string, password: string) => Promise<SessionStatus>;
  /** Thiết lập phiên sau khi đăng ký (khóa vừa sinh trên thiết bị). */
  startSession: (token: string, user: SelfUser, masterKey: Uint8Array) => Promise<void>;
  unlockWithPassword: (password: string) => Promise<void>;
  unlockWithMasterKey: (masterKey: Uint8Array) => Promise<void>;
  /**
   * Các mảnh đã lấy được bằng mật khẩu lúc đăng nhập nhưng chưa đủ mở khóa (vd vừa đặt lại mật khẩu
   * nên Share 2 cũ không mở được) → trang khôi phục chỉ cần thêm mã QR.
   * Chỉ nằm trong bộ nhớ, không ghi xuống thiết bị; xóa khi mở khóa xong hoặc đăng xuất.
   */
  sharesFromLogin: () => string[];
  refreshUser: () => Promise<void>;
  logout: () => void;
  forgetDevice: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const ROLE_HOME: Record<UserRole, string> = {
  ADMIN: "/admin",
  FACILITY_ADMIN: "/admin",
  DOCTOR: "/doctor",
  PATIENT: "/patient",
};

export function hasPasswordUnlock(user: SelfUser | null): boolean {
  return !!user?.encryptedKeyBundle?.passwordWrap;
}

function bundleOf(user: SelfUser): KeyBundle {
  if (!isKeyBundle(user.encryptedKeyBundle)) {
    throw new Error("Tài khoản chưa được cấp khóa bảo mật. Vui lòng liên hệ quản trị viên.");
  }
  return user.encryptedKeyBundle;
}

/** Bệnh nhân: các mảnh mở được bằng mật khẩu — Share 2 (gói khóa) và Share 3 (dịch vụ lưu ký). */
export async function sharesFromPassword(user: SelfUser, password: string): Promise<string[]> {
  const out: string[] = [];
  const share2 = isKeyBundle(user.encryptedKeyBundle) ? await unwrapShareWithPassword(user.encryptedKeyBundle, password) : null;
  if (share2) out.push(share2);
  // Lỗi (chưa thiết lập lưu ký, quá giới hạn) thì bỏ qua — trang khôi phục vẫn cho thử lại.
  if (user.recoveryShares?.includes("CUSTODY_MASTER")) {
    const share3 = await api
      .fetchCustodyShare(password)
      .then((r) => r.share)
      .catch(() => null);
    if (share3) out.push(share3);
  }
  return out;
}

async function openKeys(user: SelfUser, masterKey: AesKeyInput): Promise<UnlockedKeys> {
  const payload = await openKeyBundle(bundleOf(user), masterKey);
  const wallet = new Wallet(payload.ecdsaPrivateKey);
  if (user.walletAddress && wallet.address.toLowerCase() !== user.walletAddress.toLowerCase()) {
    throw new Error("Mã QR khôi phục không thuộc về tài khoản này.");
  }
  const rsaPrivateKey = await importRsaPrivateKey(payload.rsaPrivateKeyPkcs8);
  if (user.role === "DOCTOR") return { rsaPrivateKey, wallet, facility: await loadFacilityKey(rsaPrivateKey) };
  return { rsaPrivateKey, wallet };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [user, setUser] = useState<SelfUser | null>(null);
  const [keys, setKeys] = useState<UnlockedKeys | null>(null);
  const loginShares = useRef<string[]>([]);

  const reset = useCallback(() => {
    loginShares.current = [];
    tokenStore.set(null);
    setUser(null);
    setKeys(null);
    setStatus("anonymous");
    // Xóa dữ liệu đã tải của người vừa đăng xuất — người sau đăng nhập trên cùng tab không thấy lại.
    void mutateCache(() => true, undefined, { revalidate: false });
  }, []);

  const tryDeviceUnlock = useCallback(async (u: SelfUser): Promise<UnlockedKeys | null> => {
    const deviceKey = await loadDeviceKey(u.id);
    if (!deviceKey) return null;
    try {
      return await openKeys(u, deviceKey);
    } catch {
      return null;
    }
  }, []);

  // Khôi phục phiên khi tải lại trang.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!tokenStore.get()) {
        if (!cancelled) setStatus("anonymous");
        return;
      }
      try {
        const { user: me } = await api.getMe();
        const unlocked = await tryDeviceUnlock(me);
        if (cancelled) return;
        setUser(me);
        setKeys(unlocked);
        setStatus(unlocked ? "ready" : "locked");
      } catch {
        if (!cancelled) reset();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reset, tryDeviceUnlock]);

  useEffect(() => onUnauthorized(reset), [reset]);

  const persistAndOpen = useCallback(async (u: SelfUser, masterKey: Uint8Array) => {
    try {
      const unlocked = await openKeys(u, masterKey);
      await saveDeviceKey(u.id, masterKey).catch(() => undefined);
      loginShares.current = [];
      setKeys(unlocked);
      setStatus("ready");
    } finally {
      wipe(masterKey);
    }
  }, []);

  const login = useCallback<SessionContextValue["login"]>(
    async (email, password) => {
      loginShares.current = [];
      const { token, user: me } = await api.login(email, password);
      tokenStore.set(token);
      setUser(me);
      if (hasPasswordUnlock(me)) {
        const mk = await unwrapMasterKeyWithPassword(bundleOf(me), password);
        await persistAndOpen(me, mk);
        const full = await api.getMe().catch(() => null);
        if (full) setUser(full.user);
        return "ready";
      }
      const unlocked = await tryDeviceUnlock(me);
      const full = await api.getMe().catch(() => null);
      const u = full?.user ?? me;
      setUser(u);
      if (!unlocked) {
        // Thiết bị mới: mật khẩu mở Share 2 + lấy Share 3 → đủ 2/3, không cần mã QR.
        const shares = await sharesFromPassword(u, password);
        if (shares.length >= 2) {
          try {
            await persistAndOpen(u, recoverMasterKey(shares));
            return "ready";
          } catch {
            // Mảnh không khớp gói khóa → rơi xuống trang khôi phục bằng mã QR.
          }
        }
        loginShares.current = shares;
      }
      setKeys(unlocked);
      const next: SessionStatus = unlocked ? "ready" : "locked";
      setStatus(next);
      return next;
    },
    [persistAndOpen, tryDeviceUnlock],
  );

  const startSession = useCallback<SessionContextValue["startSession"]>(
    async (token, u, masterKey) => {
      tokenStore.set(token);
      setUser(u);
      await persistAndOpen(u, masterKey);
    },
    [persistAndOpen],
  );

  const unlockWithPassword = useCallback(
    async (password: string) => {
      if (!user) throw new ApiError(401, "UNAUTHORIZED", "Vui lòng đăng nhập lại.");
      await persistAndOpen(user, await unwrapMasterKeyWithPassword(bundleOf(user), password));
    },
    [user, persistAndOpen],
  );

  const unlockWithMasterKey = useCallback(
    async (masterKey: Uint8Array) => {
      if (!user) throw new ApiError(401, "UNAUTHORIZED", "Vui lòng đăng nhập lại.");
      await persistAndOpen(user, masterKey);
    },
    [user, persistAndOpen],
  );

  const sharesFromLogin = useCallback(() => loginShares.current, []);

  const refreshUser = useCallback(async () => {
    const { user: me } = await api.getMe();
    setUser(me);
  }, []);

  const forgetDevice = useCallback(async () => {
    if (user) await forgetDeviceKey(user.id);
    reset();
  }, [user, reset]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      user,
      keys,
      login,
      startSession,
      unlockWithPassword,
      unlockWithMasterKey,
      sharesFromLogin,
      refreshUser,
      logout: reset,
      forgetDevice,
    }),
    [status, user, keys, login, startSession, unlockWithPassword, unlockWithMasterKey, sharesFromLogin, refreshUser, reset, forgetDevice],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession phải nằm trong <SessionProvider>");
  return ctx;
}

/** Dùng trong các trang đã qua `RequireRole` — khóa & người dùng chắc chắn có mặt. */
export function useUnlocked(): { user: SelfUser; keys: UnlockedKeys } {
  const { user, keys } = useSession();
  if (!user || !keys) throw new Error("Phiên chưa mở khóa");
  return { user, keys };
}
