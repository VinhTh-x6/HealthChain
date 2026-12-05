"use client";

import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { ClipboardCheck, ShieldCheck, Siren } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmergencyAccessBadge, EmergencyReviewBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { EmergencyRequestDto } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { textHash } from "@/lib/crypto/rawTx";
import { doctorName, formatDateTime } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type Filter = "pending" | "audited" | "all";

function ReviewDialog({ item, onDone }: { item: EmergencyRequestDto; onDone: () => void }) {
  const { keys } = useUnlocked();
  const [note, setNote] = useState("");
  const ok = note.trim().length >= 5;
  return (
    <ConfirmDialog
      trigger={
        <Button className="min-h-11">
          <ClipboardCheck aria-hidden /> Ghi kết luận hậu kiểm
        </Button>
      }
      title="Kết luận hậu kiểm lần mở cấp cứu"
      description={`Bệnh nhân ${item.patient.fullName} · ${item.facility.name}. Kết luận được ký số và lưu vĩnh viễn, không sửa được sau khi ký.`}
      confirmBlocked={!ok}
      confirmLabel="Ký số & hoàn tất"
      onConfirm={async () => {
        if (!ok) return false;
        try {
          const signedTx = await prepareAndSign(keys.wallet, "markEmergencyAudited", [item.id, textHash(note)]);
          await api.reviewEmergencyAudit(item.id, note.trim(), signedTx);
          toast.success("Đã lưu kết luận hậu kiểm");
          setNote("");
          onDone();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`note-${item.id}`}>
          Kết luận hậu kiểm <span className="text-destructive">*</span>
        </Label>
        <Textarea
          id={`note-${item.id}`}
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="VD: Đã đối chiếu bệnh án cấp cứu, việc mở thông tin phù hợp quy trình."
        />
        <p className={cn("text-sm", note && !ok ? "text-destructive" : "text-muted-foreground")}>Tối thiểu 5 ký tự.</p>
      </div>
    </ConfirmDialog>
  );
}

function Pill({ tone, children }: { tone: "wait" | "ok" | "muted"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap",
        tone === "wait" && "bg-[#FFEDD5] text-[#9A3412]",
        tone === "ok" && "bg-[#DCFCE7] text-[#166534]",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function AuditCard({ item, canReview, onChanged }: { item: EmergencyRequestDto; canReview: boolean; onChanged: () => void }) {
  return (
    <article className={cn("rounded-2xl border bg-card p-5", !item.audited && "border-[#FED7AA]")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-xl",
              item.audited ? "bg-muted text-[#334155]" : "bg-[#FFEDD5] text-[#9A3412]",
            )}
            aria-hidden
          >
            <Siren className="size-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{item.patient.fullName}</h2>
            <p className="text-sm text-muted-foreground">
              {item.facility.name} · mở lúc {formatDateTime(item.createdAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <EmergencyAccessBadge active={item.accessActive} />
          <EmergencyReviewBadge status={item.reviewStatus} />
          {item.audited ? (
            <Pill tone="ok">
              <ShieldCheck className="size-3.5" aria-hidden /> Đã hậu kiểm
            </Pill>
          ) : (
            <Pill tone="wait">Chờ hậu kiểm</Pill>
          )}
        </div>
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-3 text-base sm:grid-cols-2">
        <div>
          <dt className="text-caption text-muted-foreground">Bác sĩ mở</dt>
          <dd className="font-medium">{doctorName(item.requester.fullName)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted-foreground">Trực lãnh đạo xác nhận</dt>
          <dd className="font-medium">
            {item.reviewer ? `${doctorName(item.reviewer.fullName)} · ${formatDateTime(item.reviewedAt)}` : "Chưa xác nhận"}
          </dd>
        </div>
        <div>
          <dt className="text-caption text-muted-foreground">Mở quyền lúc</dt>
          <dd className="tabular-nums">{formatDateTime(item.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted-foreground">{item.accessActive ? "Tự đóng lúc" : "Đóng quyền lúc"}</dt>
          <dd className="tabular-nums">{formatDateTime(item.expiresAt)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-caption text-muted-foreground">Lý do bác sĩ ghi nhận</dt>
          <dd className="text-[#334155]">{item.reason}</dd>
        </div>
        {item.reviewNote ? (
          <div className="sm:col-span-2">
            <dt className="text-caption text-muted-foreground">Ghi chú không xác nhận của trực lãnh đạo</dt>
            <dd className="text-[#B91C1C]">{item.reviewNote}</dd>
          </div>
        ) : null}
      </dl>

      {item.audited ? (
        <div className="mt-4 rounded-xl bg-[#F0FDF4] px-4 py-3">
          <p className="text-caption text-[#166534]">Kết luận hậu kiểm · {formatDateTime(item.auditedAt)}</p>
          <p className="mt-0.5 text-base">{item.auditNote}</p>
        </div>
      ) : canReview ? (
        <div className="mt-4">
          <ReviewDialog item={item} onDone={onChanged} />
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">
          Đang chờ Quản lý {item.facility.name} rà soát và ký kết luận hậu kiểm.
        </p>
      )}

      <TechnicalDetails
        className="mt-4"
        rows={[
          { label: "Mã ca", value: item.id, copy: item.id },
          { label: "Băm lý do", value: item.reasonHash, copy: item.reasonHash },
          { label: "Giao dịch mở", value: item.txHash ?? "—", copy: item.txHash },
          { label: "Giao dịch xác nhận", value: item.reviewTxHash ?? "—", copy: item.reviewTxHash },
          { label: "Giao dịch hậu kiểm", value: item.auditTxHash ?? "—", copy: item.auditTxHash },
        ]}
      />
    </article>
  );
}

export default function AdminAuditsPage() {
  const { user } = useUnlocked();
  // Hậu kiểm là trách nhiệm của cơ sở đã cho mở thông tin (Quản lý bệnh viện). Sở Y tế chỉ giám sát, thanh tra.
  const canReview = user.role === "FACILITY_ADMIN";
  // Quản lý bệnh viện mở thẳng hàng đợi cần ký; Sở Y tế giám sát nên mặc định xem toàn bộ.
  const [filter, setFilter] = useState<Filter>(canReview ? "pending" : "all");
  const { data, error, isLoading, mutate } = useSWR(["audits", filter], () => api.listEmergencyAudits(filter), { refreshInterval: 15_000 });
  const pending = useSWR(["audits", "pending"], () => api.listEmergencyAudits("pending"), { refreshInterval: 15_000 });
  const pendingCount = pending.data?.items.length ?? 0;

  return (
    <>
      <PageHeader
        title={canReview ? "Hậu kiểm cấp cứu" : "Giám sát cấp cứu"}
        description={
          canReview
            ? "Mỗi lần mở thông tin cấp cứu tại cơ sở phải được rà soát và ký kết luận hậu kiểm. Ca bác sĩ trực lãnh đạo không xác nhận hoặc chưa xác nhận được xếp lên đầu."
            : "Theo dõi các lần mở thông tin cấp cứu trên toàn địa bàn và tình trạng hậu kiểm của từng cơ sở. Hậu kiểm do Quản lý bệnh viện của từng cơ sở thực hiện."
        }
      />
      <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} className="mb-4">
        <TabsList>
          <TabsTrigger value="pending">
            Chờ hậu kiểm{pendingCount ? ` (${pendingCount})` : ""}
          </TabsTrigger>
          <TabsTrigger value="audited">Đã hậu kiểm</TabsTrigger>
          <TabsTrigger value="all">Tất cả</TabsTrigger>
        </TabsList>
      </Tabs>
      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : !data?.items.length ? (
        <EmptyState
          icon={ClipboardCheck}
          title={filter === "pending" ? "Không có lần mở cấp cứu nào chờ hậu kiểm" : "Chưa có lần mở cấp cứu nào"}
          description={filter === "pending" ? "Mọi lần mở thông tin cấp cứu đã được rà soát." : undefined}
        />
      ) : (
        <ul className="grid gap-3 2xl:grid-cols-2">
          {data.items.map((i) => (
            <li key={i.id}>
              <AuditCard
                item={i}
                canReview={canReview}
                onChanged={() => {
                  void mutate();
                  void pending.mutate();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
