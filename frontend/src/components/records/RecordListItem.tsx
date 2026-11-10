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

  return (
    <Link
      href={href}
      className={cn(
        "group flex items-center gap-3 rounded-xl border bg-card p-4 shadow-sm transition-colors duration-150 hover:border-primary/40 hover:bg-accent/40 sm:gap-4",
        shredded && "opacity-70",
      )}
    >
      <span
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-xl",
          category === "EMERGENCY_SUMMARY" ? "bg-destructive-soft text-destructive" : "bg-accent text-primary",
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="break-anywhere font-semibold leading-snug">{title}</div>
        <p className="text-sm text-muted-foreground">
          {showPatient ? <span className="font-medium text-foreground">{record.patient.fullName} · </span> : null}
          {categoryLabel(category)} · {record.facility.name} · {formatDateTime(record.createdAt)}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <AnchorBadge status={record.anchorStatus} />
          {record.version > 1 ? (
            <Badge variant="outline">
              <GitBranch aria-hidden /> Bản đính chính v{record.version}
            </Badge>
          ) : null}
          {record.nextRecordId ? <Badge variant="secondary">Đã có bản mới hơn</Badge> : null}
          {record.hasAttachment ? (
            <Badge variant="outline">
              <Paperclip aria-hidden /> Tệp đính kèm
            </Badge>
          ) : null}
          {access ? <Badge variant={record.accessMode === "EMERGENCY" ? "destructive" : "info"}>{access}</Badge> : null}
        </div>
      </div>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}
