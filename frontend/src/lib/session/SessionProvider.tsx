"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Wallet } from "ethers";
import { ApiError, onUnauthorized, tokenStore } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { SelfUser, UserRole } from "@/lib/api/types";
import { forgetDeviceKey, loadDeviceKey, saveDeviceKey } from "@/lib/crypto/deviceVault";
import { wipe } from "@/lib/crypto/encoding";
import { isKeyBundle, openKeyBundle, unwrapMasterKeyWithPassword, type KeyBundle } from "@/lib/crypto/keyBundle";
import { importRsaPrivateKey } from "@/lib/crypto/rsa";
import type { AesKeyInput } from "@/lib/crypto/aes";

/** Khóa đã mở — CHỈ tồn tại trong bộ nhớ của tab, không bao giờ gửi về máy chủ. */
export interface UnlockedKeys {
  rsaPrivateKey: CryptoKey;
  wallet: Wallet;
}

export type SessionStatus = "loading" | "anonymous" | "locked" | "ready";

interface SessionContextValue {
  status: SessionStatus;
  user: SelfUser | null;
  keys: UnlockedKeys | null;
  /** Đăng nhập; tự mở khóa bằng mật khẩu (bác sĩ / quản trị) hoặc khóa đã lưu trên thiết bị (bệnh nhân). */
  login: (email: string, password: string) => Promise<SessionStatus>;
  /** Thiết lập phiên sau khi đăng ký (khóa vừa sinh trên thiết bị). */
  startSession: (token: string, user: SelfUser, masterKey: Uint8Array) => Promise<void>;
  unlockWithPassword: (password: string) => Promise<void>;
  unlockWithMasterKey: (masterKey: Uint8Array) => Promise<void>;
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

async function openKeys(user: SelfUser, masterKey: AesKeyInput): Promise<UnlockedKeys> {
  const payload = await openKeyBundle(bundleOf(user), masterKey);
  const wallet = new Wallet(payload.ecdsaPrivateKey);
  if (user.walletAddress && wallet.address.toLowerCase() !== user.walletAddress.toLowerCase()) {
    throw new Error("Khóa khôi phục không thuộc về tài khoản này.");
  }
  const rsaPrivateKey = await importRsaPrivateKey(payload.rsaPrivateKeyPkcs8);
  return { rsaPrivateKey, wallet };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [user, setUser] = useState<SelfUser | null>(null);
  const [keys, setKeys] = useState<UnlockedKeys | null>(null);

  const reset = useCallback(() => {
    tokenStore.set(null);
    setUser(null);
    setKeys(null);
    setStatus("anonymous");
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
      setKeys(unlocked);
      setStatus("ready");
    } finally {
      wipe(masterKey);
    }
  }, []);

  const login = useCallback<SessionContextValue["login"]>(
    async (email, password) => {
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
      setUser(full?.user ?? me);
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
      refreshUser,
      logout: reset,
      forgetDevice,
    }),
    [status, user, keys, login, startSession, unlockWithPassword, unlockWithMasterKey, refreshUser, reset, forgetDevice],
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
