"use client";

import { useEffect, useMemo, useState } from "react";
import type { DiagnosticReport, Observation } from "@healthchain/shared/fhir";
import type { HealthRecordDto } from "@/lib/api/types";
import { decryptRecord } from "@/lib/crypto/records";
import { recordPrivateKey, useSession } from "@/lib/session/SessionProvider";

export interface LabSeries {
  loinc: string;
  name: string;
  unit: string;
  referenceRange?: string;
  /** Diễn giải của lần đo mới nhất (Cao / Thấp / Bất thường…). */
  interpretation?: Observation["interpretation"];
  points: Array<{ date: string; value: number }>;
}

/** Số kết quả xét nghiệm tối đa được giải mã để vẽ xu hướng. */
const MAX_REPORTS = 8;

/**
 * Chuỗi chỉ số định lượng theo thời gian, gom từ các kết quả xét nghiệm người dùng được xem.
 * Giải mã ngay trên thiết bị; bỏ qua hồ sơ không khớp bản gốc. Trả về các chỉ số có lần đo mới nhất trước.
 */
export function useLabSeries(records: HealthRecordDto[] | undefined): { series: LabSeries[]; loading: boolean } {
  const { keys } = useSession();
  const reports = useMemo(
    () =>
      (records ?? [])
        .filter(
          (r) =>
            r.fhirResourceType === "DiagnosticReport" &&
            r.categories.includes("LAB_RESULT") &&
            !r.nextRecordId &&
            r.anchorStatus !== "SHREDDED" &&
            r.ciphertext &&
            r.iv &&
            r.wrappedDek,
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, MAX_REPORTS),
    [records],
  );
  const privateKey = keys?.rsaPrivateKey ?? null;
  const signature = reports.map((r) => r.id).join(",");
  const [state, setState] = useState<{ sig: string; series: LabSeries[] }>({ sig: "", series: [] });

  useEffect(() => {
    if (!privateKey || !reports.length) return;
    let cancelled = false;
    (async () => {
      const map = new Map<string, LabSeries & { lastDate: string }>();
      // Từ cũ đến mới để thông tin (tên, đơn vị, khoảng tham chiếu) của lần mới nhất ghi đè sau cùng.
      for (const r of [...reports].reverse()) {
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
          if (!hashMatches) continue;
          for (const o of resource.result ?? []) {
            if (!o.valueQuantity) continue;
            const s = map.get(o.coding.code) ?? { loinc: o.coding.code, name: o.code, unit: o.valueQuantity.unit, points: [], lastDate: r.createdAt };
            s.points.push({ date: r.createdAt, value: o.valueQuantity.value });
            s.name = o.code;
            s.unit = o.valueQuantity.unit;
            s.referenceRange = o.referenceRange ?? s.referenceRange;
            s.interpretation = o.interpretation;
            s.lastDate = r.createdAt;
            map.set(o.coding.code, s);
          }
        } catch {
          // Không mở được thì bỏ qua — xu hướng chỉ là thông tin phụ.
        }
      }
      const series = [...map.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate)).map(({ lastDate: _lastDate, ...s }) => s);
      if (!cancelled) setState({ sig: signature, series });
    })();
    return () => {
      cancelled = true;
    };
    // `signature` đại diện cho danh sách hồ sơ xét nghiệm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privateKey, signature]);

  const ready = state.sig === signature;
  return { series: ready ? state.series : [], loading: !!privateKey && reports.length > 0 && !ready };
}
