"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Category } from "@healthchain/shared/constants";
import { CheckCircle2, HeartPulse, KeyRound, ShieldAlert, Users } from "lucide-react";
import { toast } from "sonner";
import { EmergencySummarySchema } from "@healthchain/shared/fhir";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmergencySummaryView } from "@/components/FhirRecordView";
import { QrCard } from "@/components/QrCard";
import { AnchorBadge } from "@/components/StatusBadge";
import { DetailSkeleton, EmptyState, ErrorState, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";
import { wipe } from "@/lib/crypto/encoding";
import { splitEmergencyDek } from "@/lib/crypto/emergency";
import { unwrapDek } from "@/lib/crypto/records";
import { formatShareForQr } from "@/lib/crypto/recovery";
import { formatDateTime } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { useSession, useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

/** Bản Gói sinh tồn hiện hành = bản mới nhất, chưa bị đính chính, chưa tiêu hủy. */
function latestSummary(items: HealthRecordDto[] | undefined): HealthRecordDto | null {
  let best: HealthRecordDto | null = null;
  for (const r of items ?? []) {
    if (r.categoryBitmask !== Category.EMERGENCY_SUMMARY || r.nextRecordId || r.anchorStatus === "SHREDDED") continue;
    if (!best || r.version > best.version || (r.version === best.version && r.createdAt > best.createdAt)) best = r;
  }
  return best;
}

function KeyStatus({ ready }: { ready: boolean }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border p-4",
        ready ? "border-success/30 bg-success-soft/60" : "border-warning/40 bg-warning-soft/70",
      )}
    >
      {ready ? <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden /> : <ShieldAlert className="mt-0.5 size-6 shrink-0 text-warning" aria-hidden />}
      <div>
        <p className="font-semibold">{ready ? "Khóa cấp cứu đã sẵn sàng" : "Chưa kích hoạt khóa cấp cứu"}</p>
        <p className="text-[15px] text-muted-foreground">
          {ready
            ? "Khi bạn bất tỉnh, 2 bác sĩ trực cùng xác nhận mới mở được gói này trong 2 giờ. Bạn sẽ nhận cảnh báo ngay."
            : "Bác sĩ cấp cứu chưa thể mở gói này. Hãy kích hoạt để được cứu chữa kịp thời khi khẩn cấp."}
        </p>
      </div>
    </div>
  );
}

export default function PatientEmergencyPage() {
  const { user, keys } = useUnlocked();
  const { refreshUser } = useSession();
  const records = useSWR("records:mine", () => api.listRecords());
  const summary = useMemo(() => latestSummary(records.data?.items), [records.data]);
  const dec = useDecryptedRecord(summary);
  const parsed = dec.status === "ok" ? EmergencySummarySchema.safeParse(dec.resource) : null;
  const [share3, setShare3] = useState<string | null>(null);

  const shares = user.recoveryShares ?? [];
  const ready = shares.includes("EMERGENCY_NODE_1") && shares.includes("EMERGENCY_NODE_2");

  const activate = async () => {
    if (!summary?.wrappedDek) throw new Error("Không tìm thấy khóa của Gói sinh tồn.");
    const dek = await unwrapDek(keys.rsaPrivateKey, summary.wrappedDek);
    try {
      const { node1, node2, share3: s3 } = splitEmergencyDek(dek);
      await api.setupRecovery({ emergencyShares: { node1, node2 } });
      setShare3(formatShareForQr(s3));
    } finally {
      wipe(dek);
    }
    await refreshUser();
    toast.success("Đã kích hoạt khóa cấp cứu.");
  };

  return (
    <>
      <PageHeader
        icon={HeartPulse}
        title="Gói sinh tồn"
        description="Thông tin tối thiểu giúp bác sĩ cấp cứu bạn: nhóm máu, dị ứng, bệnh nền, thuốc đang dùng và người liên hệ."
      />

      {records.isLoading ? (
        <DetailSkeleton />
      ) : records.error ? (
        <ErrorState error={records.error} onRetry={() => records.mutate()} />
      ) : !summary ? (
        <EmptyState
          icon={HeartPulse}
          title="Bạn chưa có Gói sinh tồn"
          description="Hãy nhờ bác sĩ tại lần khám tới tạo Gói sinh tồn. Sau đó quay lại đây để kích hoạt khóa cấp cứu."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            <KeyStatus ready={ready} />
            <Card className="py-0">
              <CardContent className="p-5 sm:p-6">
                {parsed?.success ? (
                  <EmergencySummaryView s={parsed.data} />
                ) : parsed ? (
                  <p role="alert" className="text-destructive">Gói sinh tồn không đúng định dạng chuẩn.</p>
                ) : dec.status === "error" ? (
                  <p role="alert" className="flex items-center gap-2 text-destructive">
                    <ShieldAlert className="size-5" aria-hidden /> {dec.tampered ? "Gói sinh tồn có dấu hiệu bị sửa đổi trái phép." : dec.message}
                  </p>
                ) : dec.status === "unavailable" ? (
                  <p className="text-muted-foreground">Không mở được Gói sinh tồn trên thiết bị này.</p>
                ) : (
                  <div className="space-y-3" aria-busy="true">
                    <Skeleton className="h-6 w-40" />
                    <Skeleton className="h-24 w-full" />
                  </div>
                )}
              </CardContent>
            </Card>
            <p className="text-sm text-muted-foreground">
              Cập nhật lần cuối {formatDateTime(summary.createdAt)} bởi {summary.creatorDoctor.fullName} ({summary.facility.name}) · Phiên bản{" "}
              {summary.version}
            </p>
            <TechnicalDetails
              rows={[
                { label: "Mã hồ sơ", value: summary.id, copy: summary.id },
                { label: "Dấu vân tay dữ liệu", value: summary.technical.dataHash, copy: summary.technical.dataHash },
                { label: "Giao dịch neo", value: summary.technical.txHash ?? "Đang chờ", copy: summary.technical.txHash },
                { label: "Trạng thái", value: <AnchorBadge status={summary.anchorStatus} /> },
              ]}
            />
          </div>

          <aside className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <KeyRound className="size-5 text-primary" aria-hidden /> Khóa cấp cứu
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-[15px]">
                <p className="text-muted-foreground">
                  Khóa mở gói được chia làm 3 phần: 2 phần giữ tại 2 điểm lưu ký độc lập, 1 phần giao cho người thân của bạn. Cần 2 phần mới mở được.
                </p>
                <ConfirmDialog
                  trigger={
                    <Button className="w-full" disabled={!summary.wrappedDek}>
                      <KeyRound aria-hidden /> {ready ? "Làm mới khóa cấp cứu" : "Kích hoạt khóa cấp cứu"}
                    </Button>
                  }
                  title={ready ? "Làm mới khóa cấp cứu?" : "Kích hoạt khóa cấp cứu?"}
                  description={
                    <span>
                      Thiết bị của bạn sẽ chia khóa Gói sinh tồn hiện hành thành 3 phần. {ready ? "Các phần cũ sẽ được thay thế. " : ""}Sau đó bạn
                      nhận một mã QR để in và giao cho người thân.
                    </span>
                  }
                  confirmLabel={ready ? "Làm mới" : "Kích hoạt"}
                  onConfirm={async () => {
                    try {
                      await activate();
                    } catch (e) {
                      toast.error(errorMessage(e));
                      throw e;
                    }
                  }}
                />
                {ready && !share3 ? (
                  <p className="text-sm text-muted-foreground">
                    Nếu bác sĩ vừa cập nhật Gói sinh tồn (phiên bản mới), hãy bấm “Làm mới” để khóa cấp cứu khớp với bản mới nhất.
                  </p>
                ) : null}
              </CardContent>
            </Card>

            {share3 ? (
              <Card className="border-destructive/30">
                <CardContent className="space-y-3">
                  <p className="flex items-center gap-2 font-semibold">
                    <Users className="size-5 text-destructive" aria-hidden /> Phần khóa cho người thân
                  </p>
                  <p className="text-sm text-muted-foreground">
                    In hoặc tải mã này và giao cho người thân tin cậy. Mã chỉ hiện <strong>một lần</strong> — hệ thống không lưu lại.
                  </p>
                  <QrCard value={share3} tone="destructive" fileName="khoa-cap-cuu-nguoi-than" size={220} />
                  <Button variant="ghost" className="w-full" onClick={() => setShare3(null)}>
                    Tôi đã lưu, ẩn mã
                  </Button>
                </CardContent>
              </Card>
            ) : null}
          </aside>
        </div>
      )}
    </>
  );
}
