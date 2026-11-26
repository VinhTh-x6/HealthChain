"use client";

import { useEffect, useState } from "react";
import type { HealthRecordDto } from "@/lib/api/types";
import { decryptRecord, RecordDecryptError } from "@/lib/crypto/records";
import { recordPrivateKey, useSession } from "@/lib/session/SessionProvider";

export type DecryptState<T = unknown> =
  | { status: "idle" }
  | { status: "decrypting" }
  | { status: "ok"; resource: T; hashMatches: boolean; localHash: string }
  | { status: "unavailable"; reason: "shredded" | "no-key" }
  | { status: "error"; tampered: boolean; message: string };

/** Giới hạn số hồ sơ giải mã đồng thời (RSA-OAEP + AES) để giao diện không bị khựng trên điện thoại. */
const MAX_CONCURRENT = 3;
let active = 0;
const queue: Array<() => void> = [];
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => queue.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

/**
 * Giải mã hồ sơ NGAY TRÊN THIẾT BỊ bằng khóa RSA trong bộ nhớ phiên (khóa riêng, hoặc khóa lưu trữ của bệnh viện
 * khi hồ sơ được mở với tư cách cơ sở lưu trữ), rồi băm lại để so với `dataHash`.
 * Giải mã thất bại (AES-GCM từ chối) ⇒ ciphertext bị sửa ⇒ báo đỏ.
 */
export function useDecryptedRecord<T = unknown>(record: HealthRecordDto | null | undefined, enabled = true): DecryptState<T> {
  const { keys } = useSession();
  const [state, setState] = useState<DecryptState<T>>({ status: "idle" });
  const id = record?.id;
  const ciphertext = record?.ciphertext ?? null;
  const iv = record?.iv ?? null;
  const wrappedDek = record?.wrappedDek ?? null;
  const dataHash = record?.technical.dataHash ?? null;
  const shredded = record?.anchorStatus === "SHREDDED";
  const privateKey = record ? recordPrivateKey(keys, record) : null;

  useEffect(() => {
    if (!id || !enabled) return;
    let cancelled = false;
    const run = async (): Promise<DecryptState<T>> => {
      if (shredded) return { status: "unavailable", reason: "shredded" };
      if (!ciphertext || !iv || !wrappedDek || !privateKey) return { status: "unavailable", reason: "no-key" };
      try {
        const r = await withSlot(() => decryptRecord<T>({ privateKey, wrappedDek, ciphertext, iv, dataHash }));
        return { status: "ok", resource: r.resource, hashMatches: r.hashMatches, localHash: r.localHash };
      } catch (e) {
        return {
          status: "error",
          tampered: e instanceof RecordDecryptError && !/Khóa của bạn/.test(e.message),
          message: e instanceof Error ? e.message : "Không giải mã được hồ sơ.",
        };
      }
    };
    queueMicrotask(() => {
      if (!cancelled) setState({ status: "decrypting" });
    });
    run().then((s) => {
      if (!cancelled) setState(s);
    });
    return () => {
      cancelled = true;
    };
  }, [id, ciphertext, iv, wrappedDek, dataHash, shredded, privateKey, enabled]);

  return state;
}
