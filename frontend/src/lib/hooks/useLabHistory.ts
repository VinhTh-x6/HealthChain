"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import type { DiagnosticReport } from "@healthchain/shared/fhir";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";
import { decryptRecord } from "@/lib/crypto/records";
import { recordPrivateKey, useSession } from "@/lib/session/SessionProvider";

export interface LabPoint {
  date: string;
  value: number;
  unit: string;
}

/** Số lần xét nghiệm trước đó được giải mã để vẽ xu hướng (giới hạn để không khựng trên điện thoại). */
const MAX_PREVIOUS = 6;

/**
 * Lịch sử giá trị theo mã LOINC từ các kết quả xét nghiệm TRƯỚC hồ sơ đang xem (của chính bệnh nhân).
 * Giải mã ngay trên thiết bị, không gửi gì về máy chủ. Trả về map `loinc → điểm theo thời gian tăng dần`.
 */
export function useLabHistory(current: HealthRecordDto | undefined, enabled: boolean): Map<string, LabPoint[]> {
  const { keys } = useSession();
  const list = useSWR(enabled ? "records:mine" : null, () => api.listRecords());
  const previous = useMemo(() => {
    if (!current) return [];
    return (list.data?.items ?? [])
      .filter(
        (r) =>
          r.id !== current.id &&
          r.fhirResourceType === "DiagnosticReport" &&
          r.categories.includes("LAB_RESULT") &&
          !r.nextRecordId &&
          r.anchorStatus !== "SHREDDED" &&
          r.createdAt < current.createdAt &&
          r.ciphertext &&
          r.iv &&
          r.wrappedDek,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_PREVIOUS);
  }, [list.data, current]);

  const [history, setHistory] = useState<Map<string, LabPoint[]>>(() => new Map());
  const privateKey = keys?.rsaPrivateKey ?? null;
  const signature = previous.map((r) => r.id).join(",");

  useEffect(() => {
    if (!enabled || !privateKey || !previous.length) return;
    let cancelled = false;
    (async () => {
      const out = new Map<string, LabPoint[]>();
      for (const r of previous) {
        const key = recordPrivateKey(keys, r);
        if (!key) continue;
        try {
          const { resource, hashMatches } = await decryptRecord<DiagnosticReport>({
            privateKey: key,
            wrappedDek: r.wrappedDek!,
            ciphertext: r.ciphertext!,
            iv: r.iv!,
            dataHash: r.technical.dataHash,
          });
          if (!hashMatches) continue; // Không dùng dữ liệu không khớp bản gốc để vẽ xu hướng.
          for (const o of resource.result ?? []) {
            if (!o.valueQuantity) continue;
            const pts = out.get(o.coding.code) ?? [];
            pts.push({ date: r.createdAt, value: o.valueQuantity.value, unit: o.valueQuantity.unit });
            out.set(o.coding.code, pts);
          }
        } catch {
          // Bỏ qua hồ sơ không mở được — xu hướng chỉ là thông tin phụ.
        }
      }
      for (const pts of out.values()) pts.sort((a, b) => a.date.localeCompare(b.date));
      if (!cancelled) setHistory(out);
    })();
    return () => {
      cancelled = true;
    };
    // `signature` đại diện cho danh sách hồ sơ trước đó.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, privateKey, signature]);

  return history;
}
