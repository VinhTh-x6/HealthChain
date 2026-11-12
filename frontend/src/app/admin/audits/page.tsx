"use client";

import { useState } from "react";
import useSWR from "swr";
import { ClipboardCheck, ShieldCheck, Siren } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmergencyStatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { EmergencyRequestDto } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { textHash } from "@/lib/crypto/rawTx";
import { formatDateTime } from "@/lib/format";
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
        <Button>
          <ClipboardCheck aria-hidden /> Hoàn tất hậu kiểm
        </Button>
      }
      title="Hoàn tất hậu kiểm ca cấp cứu"
      description={`Bệnh nhân ${item.patient.fullName} · ${item.facility.name}. Kết luận hậu kiểm được ký số và ghi vĩnh viễn, không thể sửa.`}
      confirmLabel="Ký số & hoàn tất"
      onConfirm={async () => {
        if (!ok) return false;
        try {
          const signedTx = await prepareAndSign(keys.wallet, "markEmergencyAudited", [item.id, textHash(note)]);
          await api.reviewEmergencyAudit(item.id, note.trim(), signedTx);
          toast.success("Đã hoàn tất hậu kiểm.");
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
          placeholder="vd: Đã đối chiếu bệnh án cấp cứu, truy cập phù hợp quy trình."
        />
        <p className={cn("text-sm", note && !ok ? "text-destructive" : "text-muted-foreground")}>Tối thiểu 5 ký tự.</p>
      </div>
    </ConfirmDialog>
  );
}

function AuditCard({ item, onChanged }: { item: EmergencyRequestDto; onChanged: () => void }) {
  return (
    <Card className={cn("py-4", !item.audited && "border-l-4 border-l-warning")}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-lg font-semibold">
              <Siren className="size-5 text-destructive" aria-hidden /> {item.patient.fullName}
            </p>
            <p className="text-sm text-muted-foreground">
              {item.facility.name} ({item.facility.facilityCode})
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <EmergencyStatusBadge status={item.status} />
            {item.audited ? (
              <Badge variant="success">
                <ShieldCheck aria-hidden /> Đã hậu kiểm
              </Badge>
            ) : (
              <Badge variant="warning">Chờ hậu kiểm</Badge>
            )}
          </div>
        </div>
        <dl className="grid gap-x-6 gap-y-1 text-[15px] md:grid-cols-2">
          <div>
            <dt className="inline text-muted-foreground">Bác sĩ yêu cầu: </dt>
            <dd className="inline font-medium">{item.requester.fullName}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Bác sĩ xác nhận: </dt>
            <dd className="inline font-medium">{item.approver?.fullName ?? "—"}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Mở quyền: </dt>
            <dd className="inline">{formatDateTime(item.approvedAt)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Hết hạn: </dt>
            <dd className="inline">{formatDateTime(item.expiresAt)}</dd>
          </div>
          <div className="md:col-span-2">
            <dt className="inline text-muted-foreground">Lý do: </dt>
            <dd className="inline">“{item.reason}”</dd>
          </div>
          {item.audited ? (
            <div className="rounded-lg bg-success-soft/60 p-3 md:col-span-2">
              <dt className="text-sm text-muted-foreground">Kết luận hậu kiểm · {formatDateTime(item.auditedAt)}</dt>
              <dd className="mt-1">{item.auditNote}</dd>
            </div>
          ) : null}
        </dl>
        <div className="flex flex-wrap items-center gap-2">{!item.audited ? <ReviewDialog item={item} onDone={onChanged} /> : null}</div>
        <TechnicalDetails
          rows={[
            { label: "Mã yêu cầu", value: item.id, copy: item.id },
            { label: "Băm lý do", value: item.reasonHash, copy: item.reasonHash },
            { label: "Giao dịch yêu cầu", value: item.txHash ?? "—", copy: item.txHash },
            { label: "Giao dịch xác nhận", value: item.approveTxHash ?? "—", copy: item.approveTxHash },
            { label: "Giao dịch hậu kiểm", value: item.auditTxHash ?? "—", copy: item.auditTxHash },
          ]}
        />
      </CardContent>
    </Card>
  );
}

export default function AdminAuditsPage() {
  const [filter, setFilter] = useState<Filter>("pending");
  const { data, error, isLoading, mutate } = useSWR(["audits", filter], () => api.listEmergencyAudits(filter), { refreshInterval: 15_000 });

  return (
    <>
      <PageHeader
        icon={ClipboardCheck}
        title="Hậu kiểm truy cập khẩn cấp"
        description="Mọi ca Break-Glass đã được 2 bác sĩ mở bắt buộc phải được rà soát và ký xác nhận hậu kiểm."
      />
      <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} className="mb-4">
        <TabsList>
          <TabsTrigger value="pending">Chờ hậu kiểm</TabsTrigger>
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
          title={filter === "pending" ? "Không có ca nào chờ hậu kiểm" : "Chưa có ca nào"}
          description={filter === "pending" ? "Mọi ca truy cập khẩn cấp đã được rà soát." : undefined}
        />
      ) : (
        <ul className="grid gap-3 2xl:grid-cols-2">
          {data.items.map((i) => (
            <li key={i.id}>
              <AuditCard item={i} onChanged={() => void mutate()} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
