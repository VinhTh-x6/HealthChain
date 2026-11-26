"use client";

import { useMemo } from "react";
import useSWR from "swr";
import { EmergencySummarySchema, type EmergencySummary } from "@healthchain/shared/fhir";
import * as api from "@/lib/api/endpoints";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { latestEmergencySummary } from "@/lib/records";

/** Hồ sơ của bệnh nhân + bản Thông tin cấp cứu hiện hành, đã giải mã trên thiết bị. */
export function useEmergencySummary() {
  const records = useSWR("records:mine", () => api.listRecords());
  const summary = useMemo(() => latestEmergencySummary(records.data?.items), [records.data]);
  const decrypted = useDecryptedRecord(summary);
  const parsed = decrypted.status === "ok" ? EmergencySummarySchema.safeParse(decrypted.resource) : null;
  const data: EmergencySummary | null = parsed?.success ? parsed.data : null;
  return { records, summary, decrypted, parsed, data };
}
