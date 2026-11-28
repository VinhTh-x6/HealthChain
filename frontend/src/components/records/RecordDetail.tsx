"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { ArrowLeft, FileDown, GitBranch, Loader2, Lock, Paperclip, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fhirTitle, FhirRecordView } from "@/components/FhirRecordView";
import { QrCard } from "@/components/QrCard";
import { VerifyHeadline, verificationRows } from "@/components/QrVerify";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { FhirExportButton } from "@/components/records/FhirExportButton";
import { CategoryBadges, IntegrityBadge, type IntegrityView } from "@/components/StatusBadge";
import { DetailSkeleton, EmptyState, ErrorState } from "@/components/states";
import { WatermarkViewer } from "@/components/WatermarkViewer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";
import { wipe } from "@/lib/crypto/encoding";
import { decryptAttachment, unwrapDek } from "@/lib/crypto/records";
import { categoryLabel, doctorName, formatDateTime, genderAge, quoteReason, shortHash } from "@/lib/format";
import { useDecryptedRecord, type DecryptState } from "@/lib/hooks/useDecryptedRecord";
import { verifyUrl } from "@/lib/navigation";
import { recordPrivateKey, useSession } from "@/lib/session/SessionProvider";

export interface RecordDetailContext {
  record: HealthRecordDto;
  decrypted: DecryptState;
  integrity: IntegrityView;
  refresh: () => Promise<void>;
}

export function integrityOf(dec: DecryptState, server: IntegrityView | undefined): IntegrityView {
  if (dec.status === "error" && dec.tampered) return "TAMPERED";
  if (dec.status === "ok" && !dec.hashMatches) return "TAMPERED";
  return server ?? "CHECKING";
}

export function AttachmentViewer({ record }: { record: HealthRecordDto }) {
  const { keys } = useSession();
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ url: string; type: string } | null>(null);

  useEffect(() => () => {
    if (file) URL.revokeObjectURL(file.url);
  }, [file]);

  const open = async () => {
    const privateKey = recordPrivateKey(keys, record);
    if (!privateKey || !record.wrappedDek) return;
    setBusy(true);
    try {
      const [{ attachment }, dek] = await Promise.all([api.getAttachment(record.id), unwrapDek(privateKey, record.wrappedDek)]);
      try {
        const blob = await decryptAttachment(dek, attachment);
        setFile({ url: URL.createObjectURL(blob), type: blob.type });
      } finally {
        wipe(dek);
      }
    } catch (e) {
      toast.error(errorMessage(e) || "Không mở được tệp đính kèm.");
    } finally {
      setBusy(false);
    }
  };

  if (!file) {
    return (
      <Button variant="outline" onClick={open} disabled={busy || !record.wrappedDek}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Paperclip aria-hidden />} Mở tệp đính kèm
      </Button>
    );
  }
  if (file.type.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element -- ảnh giải mã cục bộ (blob:), không qua tối ưu ảnh của Next
    return <img src={file.url} alt="Tệp đính kèm của hồ sơ" className="max-h-[70vh] w-full rounded-lg object-contain" />;
  }
  return (
    <Button asChild variant="outline">
      <a href={file.url} download={`tep-dinh-kem-${record.id.slice(2, 10)}`}>
        <FileDown aria-hidden /> Tải tệp đã giải mã
      </a>
    </Button>
  );
}

/** Hồ sơ đang chờ giao dịch on-chain (neo Merkle Batch hoặc đánh dấu tiêu hủy). */
export function isAwaitingChain(record: { anchorStatus: string; technical: { shredTxHash: string | null } }): boolean {
  return record.anchorStatus === "PENDING_ANCHOR" || (record.anchorStatus === "SHREDDED" && !record.technical.shredTxHash);
}

/**
 * Chi tiết hồ sơ dùng chung cho Bệnh nhân & Bác sĩ: giải mã trên thiết bị, đối chiếu dấu Blockchain,
 * chuỗi phiên bản, tệp đính kèm, mã QR kiểm chứng. Bác sĩ luôn xem qua Dynamic Watermark.
 */
export function RecordDetail({
  recordId,
  backHref,
  backLabel,
  hrefFor,
  watermark,
  actions,
  demoTools,
  patientHref,
}: {
  recordId: string;
  /** Liên kết tới trang tóm tắt bệnh nhân (cổng bác sĩ). */
  patientHref?: (patientId: string) => string;
  backHref: string;
  backLabel: string;
  hrefFor: (id: string) => string;
  watermark?: { viewerName: string; facilityCode?: string | null };
  actions?: (ctx: RecordDetailContext) => ReactNode;
  /** Công cụ trình diễn (chỉ chế độ demo) — đặt riêng ở cột phải, không đứng cạnh thao tác chính. */
  demoTools?: (ctx: RecordDetailContext) => ReactNode;
}) {
  // Tự làm mới khi hệ thống còn đang đóng dấu / ghi nhận tiêu hủy lên Blockchain (Outbox Worker xử lý nền).
  const rec = useSWR(["record", recordId], () => api.getRecord(recordId), {
    refreshInterval: (data) => (data && isAwaitingChain(data.record) ? 3000 : 0),
  });
  const record = rec.data?.record;
  const ver = useSWR(
    record ? ["verify", recordId, record.technical.dataHash, record.anchorStatus, record.technical.shredTxHash] : null,
    () => api.verifyRecord(recordId),
    // Giữ kết quả cũ trong lúc kiểm chứng lại → thẻ kiểm chứng không bị tháo/gắn lại (mục chi tiết đang mở không tự đóng).
    { revalidateOnFocus: false, keepPreviousData: true },
  );
  // Không bao giờ hiển thị kết quả giữ lại của một hồ sơ khác (khi chuyển giữa v1 ↔ v2).
  const verification = ver.data?.verification.recordId.toLowerCase() === recordId.toLowerCase() ? ver.data.verification : undefined;
  const dec = useDecryptedRecord(record);

  if (rec.isLoading) return <DetailSkeleton />;
  if (rec.error || !record) {
    return (
      <div className="space-y-4">
        <BackLink href={backHref} label={backLabel} />
        <ErrorState error={rec.error} title="Không mở được hồ sơ" onRetry={() => rec.mutate()} />
      </div>
    );
  }

  const integrity = integrityOf(dec, verification?.integrity);
  const refresh = async () => {
    await rec.mutate();
    await ver.mutate();
  };
  const category = record.categories[0] ?? "GENERAL_EXAM";
  const title = dec.status === "ok" ? (fhirTitle(dec.resource) ?? categoryLabel(category)) : categoryLabel(category);
  const shredded = record.anchorStatus === "SHREDDED";
  const ctx: RecordDetailContext = { record, decrypted: dec, integrity, refresh };
  const demo = demoTools?.(ctx);

  const content = shredded ? (
    <EmptyState icon={Trash2} title="Hồ sơ đã được hủy" description={`Nội dung và mọi khóa giải mã đã bị xóa vĩnh viễn lúc ${formatDateTime(record.shreddedAt)}.`} />
  ) : dec.status === "ok" ? (
    <div className="p-5 sm:p-6">
      <FhirRecordView resource={dec.resource} hideTitle />
    </div>
  ) : dec.status === "error" ? (
    <div className="flex flex-col items-center gap-2 p-8 text-center text-destructive">
      <ShieldAlert className="size-10" aria-hidden />
      <p className="text-lg font-semibold">Không thể mở nội dung hồ sơ</p>
      <p className="max-w-md text-pretty text-muted-foreground">
        {dec.tampered ? "Dữ liệu lưu trữ không còn khớp với bản gốc đã đóng dấu — có dấu hiệu bị sửa đổi trái phép." : dec.message}
      </p>
    </div>
  ) : dec.status === "unavailable" ? (
    <div className="flex flex-col items-center gap-2 p-8 text-center text-muted-foreground">
      <Lock className="size-8" aria-hidden />
      <p>Bạn không có khóa để mở nội dung hồ sơ này.</p>
    </div>
  ) : (
    <div className="space-y-3 p-6" aria-busy="true">
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-28 w-full" />
    </div>
  );

  return (
    <div className="space-y-6">
      <BackLink href={backHref} label={backLabel} />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="break-anywhere text-balance text-title font-bold">{title}</h1>
          <p className="text-muted-foreground">
            {patientHref ? (
              <>
                <Link href={patientHref(record.patient.id)} className="font-medium text-foreground hover:text-primary hover:underline">
                  {record.patient.fullName}
                </Link>
                {genderAge(record.patient) ? ` (${genderAge(record.patient)})` : ""}
                {" · "}
              </>
            ) : null}
            {record.facility.name} · {doctorName(record.creatorDoctor.fullName)} · {formatDateTime(record.createdAt)}
          </p>
          <div className="flex flex-wrap gap-2">
            <IntegrityBadge status={shredded ? "SHREDDED" : !verification ? "CHECKING" : integrity} />
            <CategoryBadges mask={record.categoryBitmask} />
          </div>
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions(ctx)}</div> : null}
      </div>

      {record.version > 1 || record.nextRecordId ? (
        <div className="space-y-1 rounded-2xl border border-[#BAE6FD] bg-[#F0F9FF] p-4 text-base">
            <p className="flex items-center gap-2 font-semibold text-[#075985]">
              <GitBranch className="size-4" aria-hidden /> Bản {record.version}
            </p>
            {record.previousRecordId ? (
              <p>
                Đính chính từ bản trước.{" "}
                {record.amendmentReason ? <span className="text-muted-foreground">Lý do: {quoteReason(record.amendmentReason)}. </span> : null}
                <Link className="font-semibold text-primary hover:underline" href={hrefFor(record.previousRecordId)}>
                  Xem bản {record.version - 1}
                </Link>
              </p>
            ) : null}
            {record.nextRecordId ? (
              <p>
                Hồ sơ này đã có bản đính chính mới hơn.{" "}
                <Link className="font-semibold text-primary hover:underline" href={hrefFor(record.nextRecordId)}>
                  Xem bản mới nhất
                </Link>
              </p>
            ) : null}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          {watermark && !shredded ? (
            <WatermarkViewer
              viewerName={watermark.viewerName}
              facilityCode={watermark.facilityCode}
              txRef={shortHash(record.technical.txHash ?? record.id, 4, 4)}
              emergency={record.accessMode === "EMERGENCY"}
            >
              {content}
            </WatermarkViewer>
          ) : (
            <Card className="py-0">{content}</Card>
          )}

          {record.hasAttachment && !shredded ? (
            <Card>
              <CardContent className="space-y-3">
                <h2 className="flex items-center gap-2 font-semibold">
                  <Paperclip className="size-4 text-primary" aria-hidden /> Tệp đính kèm
                </h2>
                {watermark ? (
                  <WatermarkViewer viewerName={watermark.viewerName} facilityCode={watermark.facilityCode} className="p-3">
                    <AttachmentViewer record={record} />
                  </WatermarkViewer>
                ) : (
                  <AttachmentViewer record={record} />
                )}
              </CardContent>
            </Card>
          ) : null}

          {verification ? (
            <TechnicalDetails rows={verificationRows(verification)}>
              {dec.status === "ok" && !shredded ? <FhirExportButton record={record} resource={dec.resource} /> : null}
            </TechnicalDetails>
          ) : null}
        </div>

        <aside className="space-y-4" aria-label="Kiểm chứng hồ sơ">
          {verification ? (
            <VerifyHeadline
              verification={verification}
              override={shredded ? undefined : integrity === "TAMPERED" ? "TAMPERED" : undefined}
              recordHref={hrefFor}
              titleAs="h2"
              compact
            />
          ) : ver.error ? (
            <ErrorState error={ver.error} title="Chưa kiểm chứng được" onRetry={() => ver.mutate()} />
          ) : (
            <Skeleton className="h-24 w-full rounded-2xl" />
          )}
          {!shredded ? (
            <QrCard
              value={verifyUrl(record.id)}
              title="Mã QR kiểm chứng"
              subtitle="Cơ sở y tế khác quét mã này để xác nhận hồ sơ là bản gốc."
              fileName={`kiem-chung-${record.id.slice(2, 10)}`}
              size={180}
            />
          ) : null}
          {demo ? (
            <div className="rounded-2xl border border-dashed border-warning/50 p-4">
              <p className="mb-2 text-caption font-medium text-warning">Công cụ trình diễn</p>
              {demo}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-primary hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> {label}
    </Link>
  );
}
