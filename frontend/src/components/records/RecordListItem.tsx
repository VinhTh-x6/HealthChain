"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, GitBranch, Lock, Paperclip, ShieldAlert } from "lucide-react";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { fhirTitle } from "@/components/FhirRecordView";
import { AnchorBadge } from "@/components/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { HealthRecordDto } from "@/lib/api/types";
import { categoryLabel, formatDateTime } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { cn } from "@/lib/utils";

const ACCESS_LABEL: Record<HealthRecordDto["accessMode"], string | null> = {
  OWNER: null,
  CREATOR: "Tôi tạo",
  CONSENT: "Được chia sẻ",
  EMERGENCY: "Cấp cứu",
};

/** Một dòng hồ sơ trong dòng thời gian — tự giải mã trên thiết bị để hiển thị tiêu đề. */
export function RecordListItem({ record, href, showPatient = false }: { record: HealthRecordDto; href: string; showPatient?: boolean }) {
  const dec = useDecryptedRecord(record);
  const category = record.categories[0] ?? "GENERAL_EXAM";
  const Icon = CATEGORY_ICONS[category];
  const shredded = record.anchorStatus === "SHREDDED";
  const access = ACCESS_LABEL[record.accessMode];

  let title: ReactNode;
  if (shredded) title = <span className="text-muted-foreground">Hồ sơ đã tiêu hủy</span>;
  else if (dec.status === "ok") title = fhirTitle(dec.resource) ?? categoryLabel(category);
  else if (dec.status === "error")
    title = (
      <span className="inline-flex items-center gap-1.5 text-destructive">
        <ShieldAlert className="size-4" aria-hidden /> Không mở được — dữ liệu có thể đã bị sửa
      </span>
    );
  else if (dec.status === "unavailable")
    title = (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Lock className="size-4" aria-hidden /> {categoryLabel(category)}
      </span>
    );
  else title = <Skeleton className="h-5 w-48" />;

  const meta: ReactNode[] = [];
  if (record.version > 1)
    meta.push(
      <span key="v" className="inline-flex items-center gap-1">
        <GitBranch className="size-3.5" aria-hidden /> Bản đính chính v{record.version}
      </span>,
    );
  if (record.nextRecordId) meta.push(<span key="n">Đã có bản mới hơn</span>);
  if (record.hasAttachment)
    meta.push(
      <span key="a" className="inline-flex items-center gap-1">
        <Paperclip className="size-3.5" aria-hidden /> Tệp đính kèm
      </span>,
    );

  return (
    <Link
      href={href}
      className={cn(
        "group flex items-start gap-3 rounded-xl border bg-card p-4 shadow-sm transition-colors duration-150 hover:border-primary/40 sm:gap-4",
        shredded && "opacity-70",
      )}
    >
      <Icon
        className={cn("mt-0.5 size-5 shrink-0", category === "EMERGENCY_SUMMARY" ? "text-destructive" : "text-muted-foreground")}
        strokeWidth={1.75}
        aria-hidden
      />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="space-y-0.5">
          <div className="break-anywhere font-medium leading-snug">{title}</div>
          <p className="text-sm text-muted-foreground">
            {showPatient ? <span className="text-foreground">{record.patient.fullName} · </span> : null}
            {categoryLabel(category)} · {record.facility.name} · <span className="tabular">{formatDateTime(record.createdAt)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-muted-foreground">
          <AnchorBadge status={record.anchorStatus} />
          {access ? <Badge variant={record.accessMode === "EMERGENCY" ? "destructive" : "info"}>{access}</Badge> : null}
          {meta}
        </div>
      </div>
      <ChevronRight className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}
