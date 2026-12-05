"use client";

import { useState } from "react";
import useSWR from "swr";
import { Archive, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { MIN_RECORD_RETENTION_YEARS, SHRED_REASONS, shredReasonText, type ShredReasonCode } from "@healthchain/shared/constants";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ResponsiveTable, type Column } from "@/components/ResponsiveTable";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { StoredRecordItem } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { facilityCodeToBytes32, textHash } from "@/lib/crypto/rawTx";
import { categoryLabelsOf, doctorName, formatDate, formatDateTime } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type Filter = "stored" | "shredded";

/** Ngày hết thời hạn lưu trữ tối thiểu (ngày lập + số năm luật định). */
function retentionEnd(createdAt: string): Date {
  const d = new Date(createdAt);
  d.setFullYear(d.getFullYear() + MIN_RECORD_RETENTION_YEARS);
  return d;
}

const REASON_HINT: Record<ShredReasonCode, string> = {
  WRONG_PATIENT: "Hồ sơ được lập cho nhầm người bệnh; đã có biên bản xác minh của cơ sở.",
  RETENTION_EXPIRED: `Hồ sơ đã lưu đủ thời hạn tối thiểu ${MIN_RECORD_RETENTION_YEARS} năm và hội đồng của cơ sở đã quyết định hủy.`,
  AUTHORITY_ORDER: "Có quyết định bằng văn bản của cơ quan nhà nước có thẩm quyền.",
};

/**
 * Tiêu hủy hồ sơ (Crypto-Shredding). Luật KCB 2023: hồ sơ bệnh án phải được cơ sở lưu trữ, người bệnh không tự xóa.
 * Chỉ Quản lý của cơ sở đang lưu trữ được tiêu hủy, kèm căn cứ hợp pháp — on-chain chỉ ghi dấu băm của căn cứ.
 */
function ShredDialog({ record, onDone }: { record: StoredRecordItem; onDone: () => void }) {
  const { user, keys } = useUnlocked();
  const [reason, setReason] = useState<ShredReasonCode | "">("");
  const [note, setNote] = useState("");
  const noteOk = note.trim().length >= 5;
  const blocked = !reason || !noteOk || (reason === "RETENTION_EXPIRED" && !record.retentionExpired);
  const reset = () => {
    setReason("");
    setNote("");
  };
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" className="min-h-11 text-muted-foreground hover:bg-destructive-soft hover:text-destructive">
          <Trash2 aria-hidden /> Hủy hồ sơ
        </Button>
      }
      onOpenChange={(o) => (o ? null : reset())}
      destructive
      title="Hủy hồ sơ bệnh án?"
      description={
        <span>
          Hồ sơ {categoryLabelsOf(record.categoryBitmask).join(", ").toLowerCase()} của <strong>{record.patient.fullName}</strong>, lập ngày{" "}
          {formatDate(record.createdAt)}. Nội dung và mọi khóa giải mã bị xóa vĩnh viễn; bệnh nhân và bác sĩ không đọc lại được. Chỉ còn dấu xác nhận
          hồ sơ từng tồn tại và căn cứ hủy.
        </span>
      }
      typedConfirmation="HỦY HỒ SƠ"
      confirmLabel="Ký số & hủy hồ sơ"
      cancelLabel="Giữ lại hồ sơ"
      confirmBlocked={blocked}
      onConfirm={async () => {
        if (blocked || !reason || !user.facility) return false;
        try {
          const reasonHash = textHash(shredReasonText(reason, note));
          const signedTx = await prepareAndSign(keys.wallet, "shredRecord", [record.id, facilityCodeToBytes32(user.facility.code), reasonHash]);
          const res = await api.shredStoredRecord(record.id, { reason, note: note.trim(), signedTx });
          toast.success("Đã hủy hồ sơ", { description: `Đã xóa ${res.deletedKeys} khóa giải mã. Bệnh nhân thấy lý do trong nhật ký.` });
          reset();
          onDone();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">
          Căn cứ hủy <span className="text-destructive">*</span>
        </legend>
        <RadioGroup value={reason} onValueChange={(v) => setReason(v as ShredReasonCode)} className="gap-2">
          {(Object.keys(SHRED_REASONS) as ShredReasonCode[]).map((code) => {
            const disabled = code === "RETENTION_EXPIRED" && !record.retentionExpired;
            return (
              <label
                key={code}
                htmlFor={`reason-${record.id}-${code}`}
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-xl border p-3 text-sm",
                  disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-muted/50",
                  reason === code && "border-primary bg-accent",
                )}
              >
                <RadioGroupItem id={`reason-${record.id}-${code}`} value={code} disabled={disabled} className="mt-0.5" />
                <span>
                  <span className="block font-medium text-foreground">{SHRED_REASONS[code]}</span>
                  <span className="block text-muted-foreground">
                    {disabled ? `Chưa đủ ${MIN_RECORD_RETENTION_YEARS} năm lưu trữ (lập ngày ${formatDate(record.createdAt)}).` : REASON_HINT[code]}
                  </span>
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={`note-${record.id}`}>
          Số quyết định / biên bản <span className="text-destructive">*</span>
        </Label>
        <Input id={`note-${record.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Biên bản số 15/BB-BVA ngày 20/11/2026" />
        <p className={cn("text-sm", note && !noteOk ? "text-destructive" : "text-muted-foreground")}>
          Tối thiểu 5 ký tự. Không ghi chẩn đoán hay thông tin bệnh án.
        </p>
      </div>
    </ConfirmDialog>
  );
}

export default function AdminRecordsPage() {
  const { user } = useUnlocked();
  const isFacilityAdmin = user.role === "FACILITY_ADMIN";
  const [filter, setFilter] = useState<Filter>("stored");
  const [query, setQuery] = useState("");
  const q = query.trim();
  const { data, error, isLoading, mutate } = useSWR(isFacilityAdmin ? ["admin:records", filter, q] : null, () =>
    api.listStoredRecords(filter, q || undefined),
  );

  if (!isFacilityAdmin) {
    return (
      <EmptyState
        icon={Archive}
        title="Trang dành cho Quản lý bệnh viện"
        description="Việc lưu trữ và hủy hồ sơ bệnh án do cơ sở đang lưu giữ hồ sơ thực hiện."
      />
    );
  }

  const columns: Column<StoredRecordItem>[] = [
    {
      key: "patient",
      header: "Bệnh nhân",
      hideOnCard: true,
      cell: (r) => <span className="font-medium">{r.patient.fullName}</span>,
    },
    {
      key: "kind",
      header: "Loại hồ sơ",
      hideOnCard: true,
      cell: (r) => (
        <div>
          <span className="text-[#334155]">
            {categoryLabelsOf(r.categoryBitmask).join(", ")}
            {r.version > 1 ? <span className="whitespace-nowrap text-muted-foreground"> · Bản {r.version}</span> : null}
          </span>
          {/* Cột "Bác sĩ lập" ẩn dưới xl để bảng không bị bóp: hiện tên bác sĩ ở đây. */}
          <p className="text-sm text-muted-foreground xl:hidden">{doctorName(r.creatorDoctor.fullName)}</p>
        </div>
      ),
    },
    { key: "doctor", header: "Bác sĩ lập", className: "hidden xl:table-cell", cell: (r) => <span className="text-[#334155]">{doctorName(r.creatorDoctor.fullName)}</span> },
    {
      key: "created",
      header: "Ngày lập",
      className: "w-32",
      cell: (r) => (
        <div className="whitespace-nowrap tabular-nums">
          {formatDate(r.createdAt)}
          {/* Dưới xl gộp cột "Lưu trữ đến" vào đây để các cột chữ đủ rộng. */}
          {filter === "stored" ? (
            <p className={cn("text-sm xl:hidden", r.retentionExpired ? "font-semibold text-[#9A3412]" : "text-muted-foreground")}>
              {r.retentionExpired ? `Đã đủ ${MIN_RECORD_RETENTION_YEARS} năm` : `Lưu đến ${formatDate(retentionEnd(r.createdAt))}`}
            </p>
          ) : null}
        </div>
      ),
    },
    filter === "stored"
      ? {
          key: "retention",
          header: "Lưu trữ đến",
          className: "hidden w-32 xl:table-cell",
          hideOnCard: true,
          cell: (r) =>
            r.retentionExpired ? (
              <span className="font-semibold text-[#9A3412]">Đã đủ {MIN_RECORD_RETENTION_YEARS} năm</span>
            ) : (
              <span className="tabular-nums text-[#334155]">{formatDate(retentionEnd(r.createdAt))}</span>
            ),
        }
      : {
          key: "shred",
          header: "Căn cứ hủy",
          cell: (r) => (
            <div className="min-w-0 text-sm">
              <p className="font-medium">{r.shredReason ? SHRED_REASONS[r.shredReason] : "—"}</p>
              <p className="text-muted-foreground">
                {r.shredNote} · {formatDateTime(r.shreddedAt)}
                {r.shreddedBy ? ` · ${r.shreddedBy.fullName}` : ""}
              </p>
            </div>
          ),
        },
  ];

  return (
    <>
      <PageHeader
        title="Lưu trữ hồ sơ"
        description={`Hồ sơ bệnh án đang lưu tại ${user.facility?.name ?? "cơ sở"}. Chỉ hiện thông tin quản lý, không hiện nội dung bệnh án. Hồ sơ được lưu ít nhất ${MIN_RECORD_RETENTION_YEARS} năm và chỉ được hủy khi có căn cứ hợp pháp.`}
      />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            <TabsTrigger value="stored">Đang lưu trữ</TabsTrigger>
            <TabsTrigger value="shredded">Đã hủy</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full lg:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Tìm theo tên bệnh nhân"
            placeholder="Tìm theo tên bệnh nhân…"
            className="h-11 pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {isLoading ? (
        <ListSkeleton rows={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : !data?.items.length ? (
        <EmptyState
          icon={Archive}
          title={q ? "Không có hồ sơ phù hợp" : filter === "stored" ? "Chưa có hồ sơ nào được lưu" : "Chưa hủy hồ sơ nào"}
          description={q ? "Thử tìm bằng tên khác." : undefined}
        />
      ) : (
        <ResponsiveTable
          rows={data.items}
          columns={columns}
          rowKey={(r) => r.id}
          caption={filter === "stored" ? "Hồ sơ đang lưu trữ" : "Hồ sơ đã hủy"}
          cardTitle={(r) => (
            <div>
              <p className="font-semibold">{r.patient.fullName}</p>
              <p className="text-sm text-muted-foreground">
                {categoryLabelsOf(r.categoryBitmask).join(", ")}
                {r.version > 1 ? ` · Bản ${r.version}` : ""}
              </p>
            </div>
          )}
          actionsClassName={filter === "stored" ? "w-36" : undefined}
          cardActions={(r) =>
            filter === "stored" ? (
              <ShredDialog record={r} onDone={() => void mutate()} />
            ) : (
              <TechnicalDetails
                className="text-left"
                rows={[
                  { label: "Mã hồ sơ", value: r.id, copy: r.id },
                  { label: "Giao dịch hủy hồ sơ", value: r.shredTxHash ?? "—", copy: r.shredTxHash },
                ]}
              />
            )
          }
        />
      )}
    </>
  );
}
