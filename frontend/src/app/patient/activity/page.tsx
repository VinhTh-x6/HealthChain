"use client";

import useSWR from "swr";
import type { LucideIcon } from "lucide-react";
import { Ban, Eye, History, KeyRound, ShieldCheck, Siren, Trash2 } from "lucide-react";
import { EmergencyStatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import * as api from "@/lib/api/endpoints";
import type { AuditAccessType, AuditLogItem, EmergencyAlert } from "@/lib/api/types";
import { categoryLabelsOf, formatDateTime, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACCESS: Record<AuditAccessType, { label: string; icon: LucideIcon; tone: string }> = {
  NORMAL: { label: "Đã xem hồ sơ", icon: Eye, tone: "bg-info-soft text-info" },
  EMERGENCY: { label: "Mở hồ sơ CẤP CỨU", icon: Siren, tone: "bg-destructive-soft text-destructive" },
  SHREDDED: { label: "Tiêu hủy hồ sơ", icon: Trash2, tone: "bg-secondary text-secondary-foreground" },
  CONSENT_GRANTED: { label: "Cấp quyền xem", icon: KeyRound, tone: "bg-success-soft text-success" },
  CONSENT_REVOKED: { label: "Thu hồi quyền", icon: Ban, tone: "bg-warning-soft text-warning" },
};

function EmergencyAlertCard({ alert }: { alert: EmergencyAlert }) {
  const active = alert.status === "APPROVED";
  return (
    <div role={active ? "alert" : undefined} className={cn("rounded-xl border-2 p-4", active ? "border-destructive/50 bg-destructive-soft" : "border-destructive/20 bg-card")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex items-center gap-2 font-bold text-destructive">
          <Siren className="size-5" aria-hidden /> Truy cập khẩn cấp (Break-Glass)
        </p>
        <EmergencyStatusBadge status={alert.status} />
      </div>
      <dl className="mt-2 grid gap-1 text-[15px] sm:grid-cols-2">
        <div>
          <dt className="inline text-muted-foreground">Bác sĩ yêu cầu: </dt>
          <dd className="inline font-medium">{alert.requesterName}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">Bác sĩ xác nhận: </dt>
          <dd className="inline font-medium">{alert.approverName ?? "—"}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">Cơ sở: </dt>
          <dd className="inline font-medium">{alert.facilityName}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">Thời gian: </dt>
          <dd className="inline font-medium">
            {formatDateTime(alert.approvedAt)} → {formatDateTime(alert.expiresAt)}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="inline text-muted-foreground">Lý do: </dt>
          <dd className="inline">“{alert.reason}”</dd>
        </div>
      </dl>
      <p className="mt-2 flex items-center gap-1.5 text-sm">
        {alert.audited ? (
          <>
            <ShieldCheck className="size-4 text-success" aria-hidden /> Sở Y tế đã hậu kiểm ca này.
          </>
        ) : (
          <span className="text-muted-foreground">Đang chờ Sở Y tế / cơ sở y tế hậu kiểm. Chỉ Gói thông tin cấp cứu được mở.</span>
        )}
      </p>
    </div>
  );
}

function LogItem({ item }: { item: AuditLogItem }) {
  const a = ACCESS[item.accessType];
  return (
    <li className="relative flex gap-3 pb-6 last:pb-0">
      <span className={cn("z-10 flex size-10 shrink-0 items-center justify-center rounded-full", a.tone)}>
        <a.icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("font-semibold", item.accessType === "EMERGENCY" && "text-destructive")}>{a.label}</span>
          {item.record?.categoryBitmask ? <Badge variant="outline">{categoryLabelsOf(item.record.categoryBitmask).join(", ")}</Badge> : null}
        </div>
        <p className="text-[15px]">
          {item.accessorName ?? "Không rõ"}
          {item.facilityName ? <span className="text-muted-foreground"> · {item.facilityName}</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          <time dateTime={item.timestamp}>{formatDateTime(item.timestamp)}</time> · {formatRelative(item.timestamp)}
        </p>
        <TechnicalDetails
          title="Chi tiết kỹ thuật"
          className="mt-2"
          rows={[
            { label: "Ví người truy cập", value: item.technical.accessorAddress, copy: item.technical.accessorAddress },
            { label: "Giao dịch ghi nhật ký", value: item.technical.txHash ?? "—", copy: item.technical.txHash },
            { label: "Khối", value: item.technical.blockNumber ?? "—" },
            ...(item.record ? [{ label: "Mã hồ sơ", value: item.record.id, copy: item.record.id }] : []),
          ]}
        />
      </div>
    </li>
  );
}

export default function PatientActivityPage() {
  const { data, error, isLoading, mutate } = useSWR("audit:mine", api.getMyAudit, { refreshInterval: 10_000 });

  return (
    <>
      <PageHeader icon={History} title="Ai đã mở hồ sơ của bạn" description="Mọi lần xem hồ sơ đều được ghi lại vĩnh viễn, không ai có thể xóa. Trang tự cập nhật." />
      {isLoading ? (
        <ListSkeleton rows={4} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : (
        <div className="space-y-6">
          {data && data.emergencyAlerts.length > 0 ? (
            <section className="space-y-3" aria-labelledby="em-alerts">
              <h2 id="em-alerts" className="text-lg font-semibold text-destructive">
                Cảnh báo truy cập khẩn cấp
              </h2>
              {data.emergencyAlerts.map((a) => (
                <EmergencyAlertCard key={a.id} alert={a} />
              ))}
            </section>
          ) : null}
          <section aria-labelledby="log-list">
            <h2 id="log-list" className="mb-3 text-lg font-semibold">
              Nhật ký truy cập
            </h2>
            {data && data.items.length > 0 ? (
              <Card>
                <CardContent>
                  <ol className="relative before:absolute before:top-2 before:bottom-2 before:left-5 before:w-px before:bg-border">
                    {data.items.map((i) => (
                      <LogItem key={i.id} item={i} />
                    ))}
                  </ol>
                </CardContent>
              </Card>
            ) : (
              <EmptyState icon={ShieldCheck} title="Chưa có ai mở hồ sơ của bạn" description="Khi bác sĩ xem hồ sơ bạn chia sẻ, thông tin sẽ hiện ở đây." />
            )}
          </section>
        </div>
      )}
    </>
  );
}
