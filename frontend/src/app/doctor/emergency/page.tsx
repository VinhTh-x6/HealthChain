"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { CheckCheck, Clock, Loader2, Siren, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { BreakGlassModal } from "@/components/BreakGlassModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PatientPicker } from "@/components/PatientPicker";
import { EmergencyStatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { EmergencyListItem, PatientLookup } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { randomBytes32Hex } from "@/lib/crypto/encoding";
import { textHash } from "@/lib/crypto/rawTx";
import { formatDateTime, formatRelative } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const LIST_KEY = "emergency:list";

function RequestForm({ initialPatientId, onCreated }: { initialPatientId: string | null; onCreated: () => void }) {
  const { keys } = useUnlocked();
  const [picked, setPicked] = useState<PatientLookup | null>(null);
  const [useParam, setUseParam] = useState(true);
  const fromParam = useSWR(useParam && initialPatientId && !picked ? ["patient", initialPatientId] : null, () => api.getPatient(initialPatientId!));
  const patient = picked ?? (useParam ? fromParam.data?.patient : undefined) ?? null;
  const [reason, setReason] = useState("");
  const reasonOk = reason.trim().length >= 10;

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg text-destructive">
          <Siren className="size-5" aria-hidden /> Yêu cầu truy cập khẩn cấp
        </CardTitle>
        <CardDescription>Bệnh nhân bất tỉnh, không thể tự cấp quyền. Cần 1 bác sĩ trực khác cùng cơ sở xác nhận trong 60 phút.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {patient ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
            <span className="text-muted-foreground">Bệnh nhân:</span>
            <strong>{patient.fullName}</strong>
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => {
                setPicked(null);
                setUseParam(false);
              }}
            >
              Đổi
            </Button>
          </div>
        ) : fromParam.isLoading ? (
          <ListSkeleton rows={1} />
        ) : (
          <PatientPicker onSelect={setPicked} />
        )}

        <div className="space-y-1.5">
          <Label htmlFor="em-reason">
            Lý do cấp cứu <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="em-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="vd: Bệnh nhân hôn mê sau tai nạn giao thông, cần biết nhóm máu & dị ứng thuốc"
          />
          <p className={cn("text-sm", reason && !reasonOk ? "text-destructive" : "text-muted-foreground")}>
            Tối thiểu 10 ký tự. Lý do được lưu kín, chỉ dấu xác thực của lý do được ghi lên sổ cái để hậu kiểm.
          </p>
        </div>

        <ConfirmDialog
          trigger={
            <Button variant="destructive" className="w-full sm:w-auto" disabled={!patient || !reasonOk}>
              <Siren aria-hidden /> Gửi yêu cầu Break-Glass
            </Button>
          }
          destructive
          title="Gửi yêu cầu truy cập khẩn cấp?"
          description={
            <span>
              Yêu cầu cho <strong>{patient?.fullName}</strong> sẽ được ký số bằng chứng chỉ của bạn, ghi nhật ký vĩnh viễn, thông báo cho bệnh nhân và bắt buộc qua hậu
              kiểm của Sở Y tế.
            </span>
          }
          confirmLabel="Ký & gửi yêu cầu"
          onConfirm={async () => {
            if (!patient?.patientDidHash) return false;
            try {
              const requestId = randomBytes32Hex();
              const signedTx = await prepareAndSign(keys.wallet, "requestEmergencyAccess", [requestId, patient.patientDidHash, textHash(reason)]);
              await api.requestEmergency({ requestId, patientId: patient.id, reason: reason.trim(), signedTx });
              toast.success("Đã gửi yêu cầu. Chờ bác sĩ trực thứ hai xác nhận.");
              setReason("");
              onCreated();
            } catch (e) {
              toast.error(errorMessage(e));
              throw e;
            }
          }}
        />
      </CardContent>
    </Card>
  );
}

function RequestCard({ item, onChanged }: { item: EmergencyListItem; onChanged: () => void }) {
  const { keys } = useUnlocked();
  const active = item.status === "APPROVED";
  return (
    <Card className={cn("py-4", active && "border-2 border-destructive/40")}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-lg font-semibold">{item.patient.fullName}</p>
            <p className="text-sm text-muted-foreground">
              <Clock className="mr-1 inline size-3.5" aria-hidden />
              {formatDateTime(item.createdAt)} · {formatRelative(item.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.isMine ? <Badge variant="info">Yêu cầu của tôi</Badge> : null}
            {item.audited ? <Badge variant="success">Đã hậu kiểm</Badge> : null}
            <EmergencyStatusBadge status={item.status} />
          </div>
        </div>
        <dl className="grid gap-1 text-[15px] md:grid-cols-2">
          <div>
            <dt className="inline text-muted-foreground">Bác sĩ yêu cầu: </dt>
            <dd className="inline font-medium">{item.requester.fullName}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Bác sĩ xác nhận: </dt>
            <dd className="inline font-medium">{item.approver?.fullName ?? "—"}</dd>
          </div>
          {item.expiresAt ? (
            <div>
              <dt className="inline text-muted-foreground">Hết hạn: </dt>
              <dd className="inline font-medium">{formatDateTime(item.expiresAt)}</dd>
            </div>
          ) : null}
          <div className="md:col-span-2">
            <dt className="inline text-muted-foreground">Lý do: </dt>
            <dd className="inline">“{item.reason}”</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          {item.canApprove ? (
            <ConfirmDialog
              trigger={
                <Button>
                  <UserCheck aria-hidden /> Xác nhận (bác sĩ thứ 2)
                </Button>
              }
              title="Xác nhận truy cập khẩn cấp?"
              description={`Bạn xác nhận ca cấp cứu của ${item.patient.fullName} do BS. ${item.requester.fullName} yêu cầu. Quyền mở Gói sinh tồn có hiệu lực 2 giờ và chịu hậu kiểm.`}
              confirmLabel="Ký & xác nhận"
              onConfirm={async () => {
                try {
                  const signedTx = await prepareAndSign(keys.wallet, "approveEmergencyAccess", [item.id]);
                  await api.approveEmergency(item.id, signedTx);
                  toast.success("Đã xác nhận. Bác sĩ yêu cầu có thể mở Gói sinh tồn trong 2 giờ.");
                  onChanged();
                } catch (e) {
                  toast.error(errorMessage(e));
                  throw e;
                }
              }}
            />
          ) : null}
          {item.isMine && item.status === "PENDING" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Đang chờ bác sĩ trực khác xác nhận…
            </p>
          ) : null}
          {item.isMine && active ? <BreakGlassModal requestId={item.id} patientName={item.patient.fullName} expiresAt={item.expiresAt} /> : null}
        </div>
        <TechnicalDetails
          rows={[
            { label: "Mã yêu cầu", value: item.id, copy: item.id },
            { label: "Băm lý do", value: item.reasonHash, copy: item.reasonHash },
            { label: "Giao dịch yêu cầu", value: item.txHash ?? "—", copy: item.txHash },
            { label: "Giao dịch xác nhận", value: item.approveTxHash ?? "—", copy: item.approveTxHash },
          ]}
        />
      </CardContent>
    </Card>
  );
}

function EmergencyPage() {
  const params = useSearchParams();
  const { data, error, isLoading, mutate } = useSWR(LIST_KEY, api.listEmergencies, { refreshInterval: 5_000 });
  const items = data?.items ?? [];
  const waiting = items.filter((i) => i.canApprove);

  return (
    <>
      <PageHeader
        icon={Siren}
        title="Cấp cứu Break-Glass"
        description="Mở Gói sinh tồn của bệnh nhân bất tỉnh khi có 2 bác sĩ trực cùng xác nhận. Tự hết hạn sau 2 giờ."
      />
      <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-4">
          <RequestForm initialPatientId={params.get("patientId")} onCreated={() => void mutate()} />
        </div>
        <section aria-labelledby="em-list" className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="em-list" className="text-lg font-semibold">
              Yêu cầu tại cơ sở của bạn
            </h2>
            {waiting.length ? (
              <Badge variant="warning">
                <CheckCheck aria-hidden /> {waiting.length} chờ bạn xác nhận
              </Badge>
            ) : null}
          </div>
          {isLoading ? (
            <ListSkeleton rows={3} />
          ) : error ? (
            <ErrorState error={error} onRetry={() => mutate()} />
          ) : items.length === 0 ? (
            <EmptyState icon={Siren} title="Chưa có yêu cầu cấp cứu nào" description="Các yêu cầu Break-Glass tại cơ sở của bạn sẽ hiện ở đây." />
          ) : (
            <ul className="space-y-3">
              {items.map((i) => (
                <li key={i.id}>
                  <RequestCard item={i} onChanged={() => void mutate()} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function DoctorEmergencyPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <EmergencyPage />
    </Suspense>
  );
}
