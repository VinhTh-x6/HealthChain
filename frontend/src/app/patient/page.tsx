"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Siren } from "lucide-react";
import { CATEGORY_KEYS, Category, type CategoryKey } from "@healthchain/shared/constants";
import { RecordListItem } from "@/components/records/RecordListItem";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import * as api from "@/lib/api/endpoints";
import { categoryLabel, formatDateTime } from "@/lib/format";
import { useSession } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type Filter = CategoryKey | "ALL";

export default function PatientHomePage() {
  const { user } = useSession();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [showOld, setShowOld] = useState(false);
  const records = useSWR("records:mine", () => api.listRecords());
  const audit = useSWR("audit:mine", api.getMyAudit, { refreshInterval: 15_000 });

  const activeEmergencies = audit.data?.emergencyAlerts.filter((a) => a.status === "APPROVED") ?? [];

  const items = useMemo(() => {
    const all = records.data?.items ?? [];
    return all.filter(
      (r) => (filter === "ALL" || (r.categoryBitmask & Category[filter]) !== 0) && (showOld || !r.nextRecordId),
    );
  }, [records.data, filter, showOld]);

  const counts = useMemo(() => {
    const c: Partial<Record<CategoryKey, number>> = {};
    for (const r of records.data?.items ?? []) {
      if (r.nextRecordId) continue;
      for (const k of r.categories) c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [records.data]);

  const hasOld = (records.data?.items ?? []).some((r) => r.nextRecordId);

  return (
    <>
      <PageHeader
        title="Hồ sơ sức khỏe"
        description={`${user?.fullName ?? ""} · Kết quả khám, xét nghiệm và đơn thuốc từ mọi cơ sở y tế. Chỉ bạn và người bạn cho phép mới đọc được.`}
      />

      {activeEmergencies.length > 0 ? (
        <Link
          href="/patient/activity"
          className="mb-6 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive-soft p-4 text-destructive transition-colors duration-150 hover:border-destructive/60"
          role="alert"
        >
          <Siren className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>
            <span className="block font-semibold">Hồ sơ cấp cứu của bạn đang được mở</span>
            <span className="block text-[15px] text-foreground">
              {activeEmergencies[0]!.requesterName} ({activeEmergencies[0]!.facilityName}) — đến {formatDateTime(activeEmergencies[0]!.expiresAt)}
            </span>
          </span>
        </Link>
      ) : null}

      <div className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="tablist" aria-label="Lọc theo danh mục">
        <div className="flex w-max gap-2 pb-1">
          {(["ALL", ...CATEGORY_KEYS] as Filter[]).map((k) => {
            const active = filter === k;
            const count = k === "ALL" ? undefined : counts[k];
            if (k !== "ALL" && !count) return null;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(k)}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-[15px] font-medium whitespace-nowrap transition-colors duration-150",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-muted",
                )}
              >
                {k === "ALL" ? (
                  "Tất cả"
                ) : (
                  <>
                    {categoryLabel(k)} <span className={cn("tabular", active ? "opacity-80" : "text-muted-foreground")}>{count}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {records.isLoading ? (
        <ListSkeleton rows={4} />
      ) : records.error ? (
        <ErrorState error={records.error} onRetry={() => records.mutate()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={filter === "ALL" ? "Chưa có hồ sơ nào" : "Không có hồ sơ trong danh mục này"}
          description="Khi bác sĩ tạo hồ sơ khám, xét nghiệm hay đơn thuốc cho bạn, chúng sẽ xuất hiện ở đây."
        />
      ) : (
        <ul className="space-y-3">
          {items.map((r) => (
            <li key={r.id}>
              <RecordListItem record={r} href={`/patient/records/${r.id}`} />
            </li>
          ))}
        </ul>
      )}

      {hasOld ? (
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={() => setShowOld((s) => !s)}>
            {showOld ? "Ẩn các phiên bản cũ" : "Hiện cả các phiên bản cũ đã được đính chính"}
          </Button>
        </div>
      ) : null}
    </>
  );
}
