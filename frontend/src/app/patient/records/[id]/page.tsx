"use client";

import { use, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Archive, CheckCircle2, Clock, KeyRound, Paperclip, Share2, ShieldAlert, Trash2 } from "lucide-react";
import { Category, MIN_RECORD_RETENTION_YEARS, SHRED_REASONS } from "@healthchain/shared/constants";
import type { DiagnosticReport, Observation } from "@healthchain/shared/fhir";
import { Avatar } from "@/components/Avatar";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { fhirTitle, FhirRecordView } from "@/components/FhirRecordView";
import { QrCard } from "@/components/QrCard";
import { verificationRows } from "@/components/QrVerify";
import { AttachmentViewer, integrityOf, isAwaitingChain } from "@/components/records/RecordDetail";
import { RevokeConsentButton } from "@/components/RevokeConsentButton";
import { TopBar } from "@/components/layout/TopBar";
import { DetailSkeleton, ErrorState } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { FhirExportButton } from "@/components/records/FhirExportButton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";
import { categoryLabel, doctorName, formatDate, formatDateTime, formatNumber, viDecimal } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { useLabHistory, type LabPoint } from "@/lib/hooks/useLabHistory";
import { verifyUrl } from "@/lib/navigation";
import { abnormalLabel, isAbnormal, parseRefRange, primaryCategory, splitConclusion } from "@/lib/records";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const INTERP_WORD: Record<string, string> = { High: "Cao", Low: "Thấp", Critical: "Nguy hiểm", Abnormal: "Bất thường", Normal: "Bình thường" };

function TrendChart({ name, points, current, refRange }: { name: string; points: LabPoint[]; current: LabPoint; refRange?: string }) {
  const all = [...points, current];
  const W = 318;
  const H = 156;
  const top = 26;
  const bottom = 130;
  const range = parseRefRange(refRange);
  const values = all.map((p) => p.value);
  if (range?.lo != null) values.push(range.lo);
  if (range?.hi != null) values.push(range.hi);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.15 || 1;
  const y = (v: number) => bottom - ((v - (min - pad)) / (max + pad - (min - pad))) * (bottom - top);
  const step = all.length > 1 ? (W - 68) / (all.length - 1) : 0;
  const x = (i: number) => 34 + i * step;
  const label = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  };
  const bandTop = range?.hi != null ? y(range.hi) : top - 10;
  const bandBottom = range?.lo != null ? y(range.lo) : bottom;
  const desc = all.map((p) => `${formatNumber(p.value)} ngày ${formatDate(p.date)}`).join("; ");
  return (
    <section className="rounded-2xl border bg-card p-4">
      <h2 className="text-base font-semibold">{name} qua các lần khám</h2>
      {range ? <p className="mt-0.5 mb-2 text-caption text-muted-foreground">Vùng xanh là mức bình thường ({viDecimal(refRange!)} {current.unit})</p> : <div className="mb-2" />}
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-[420px]" role="img" aria-label={`${name}: ${desc}`}>
        {range ? <rect x="0" y={bandTop} width={W} height={Math.max(0, bandBottom - bandTop)} fill="#DCFCE7" /> : null}
        {range?.hi != null ? <line x1="0" y1={bandTop} x2={W} y2={bandTop} stroke="#16A34A" strokeDasharray="4 4" strokeWidth="1" /> : null}
        <polyline points={all.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} fill="none" stroke="#0F766E" strokeWidth="2.5" strokeLinejoin="round" />
        {all.map((p, i) => {
          const last = i === all.length - 1;
          return (
            <g key={p.date + i}>
              <circle cx={x(i)} cy={y(p.value)} r={last ? 6 : 4.5} fill={last ? "#C2410C" : "#0F766E"} stroke="#fff" strokeWidth="2" />
              <text x={x(i)} y={y(p.value) - 11} textAnchor="middle" fontSize="12" fill={last ? "#9A3412" : "#334155"} fontWeight={last ? 700 : 400}>
                {formatNumber(p.value)}
              </text>
              <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="12" fill="#64748B">
                {label(p.date)}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}

function trendText(o: Observation, prev: LabPoint | undefined): string {
  const word = o.interpretation ? INTERP_WORD[o.interpretation] : undefined;
  const abnormal = isAbnormal(o);
  if (prev && o.valueQuantity) {
    const stable = Math.abs(o.valueQuantity.value - prev.value) <= Math.abs(prev.value) * 0.05;
    if (abnormal) return `${word} · lần trước ${formatNumber(prev.value)}`;
    return stable ? "Ổn định" : `Lần trước ${formatNumber(prev.value)}`;
  }
  return word ?? "";
}

function LabView({ report, record, advice, conclusion }: { report: DiagnosticReport; record: HealthRecordDto; advice: string; conclusion: string }) {
  const history = useLabHistory(record, !!report.result?.length);
  const results = report.result ?? [];
  const abnormal = results.filter(isAbnormal);
  const chartObs = (abnormal.length ? abnormal : results).find((o) => o.valueQuantity && (history.get(o.coding.code)?.length ?? 0) > 0);
  return (
    <>
      {results.length ? (
        <section className="rounded-2xl border bg-card">
          <h2 className="px-4 pt-3.5 pb-2.5 text-base font-semibold">Tất cả chỉ số</h2>
          <ul>
            {results.map((o, i) => {
              const bad = isAbnormal(o);
              const prev = history.get(o.coding.code)?.at(-1);
              return (
                <li key={`${o.coding.code}-${i}`} className="flex items-center gap-3 border-t border-muted px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{o.code}</p>
                    {o.referenceRange ? <p className="text-caption text-[#64748B]">Bình thường: {viDecimal(o.referenceRange)}</p> : null}
                  </div>
                  <div className="text-right">
                    <p className={cn("text-base font-semibold tabular", bad ? "text-[#9A3412]" : "text-foreground")}>
                      {o.valueQuantity ? formatNumber(o.valueQuantity.value) : o.valueString}{" "}
                      {o.valueQuantity ? <span className="text-caption font-normal text-[#64748B]">{o.valueQuantity.unit}</span> : null}
                    </p>
                    <p className={cn("text-caption", bad ? "text-[#9A3412]" : "text-[#64748B]")}>{trendText(o, prev)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {chartObs?.valueQuantity ? (
        <TrendChart
          name={chartObs.code}
          points={history.get(chartObs.coding.code)!}
          current={{ date: record.createdAt, value: chartObs.valueQuantity.value, unit: chartObs.valueQuantity.unit }}
          refRange={chartObs.referenceRange}
        />
      ) : null}
      {conclusion && advice ? (
        <section className="rounded-2xl border bg-card p-4">
          <h2 className="mb-1 text-base font-semibold">Kết luận của bác sĩ</h2>
          <p className="whitespace-pre-wrap text-base leading-relaxed">{conclusion}</p>
        </section>
      ) : null}
    </>
  );
}

function SummaryBox({ report, record }: { report: DiagnosticReport; record: HealthRecordDto }) {
  const { conclusion, advice } = splitConclusion(report.conclusion);
  const bad = (report.result ?? []).filter(isAbnormal);
  const abn = abnormalLabel(report);
  const items: ReactNode[] = [];
  if (abn) items.push(<><strong>{abn}</strong>: {bad.map((o) => o.code).join(", ")}.</>);
  else if (report.result?.length) items.push(<>Tất cả {report.result.length} chỉ số trong mức bình thường.</>);
  if (report.diagnosisCode) items.push(<>Chẩn đoán: {report.diagnosisCode.display}.</>);
  if (advice) items.push(<>{doctorName(record.creatorDoctor.fullName)} dặn: {advice}</>);
  else if (conclusion) items.push(<>{conclusion}</>);
  if (!items.length) return null;
  return (
    <section className="rounded-2xl border border-[#99F6E4] bg-accent p-4">
      <h2 className="mb-2.5 text-base font-semibold text-accent-foreground">{advice ? "Kết quả và lời dặn" : "Tóm tắt"}</h2>
      <ul className="flex list-disc flex-col gap-2 pl-[18px] text-base leading-relaxed text-[#134E4A]">
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </section>
  );
}

function IntegrityLine({ status, version }: { status: ReturnType<typeof integrityOf>; version: number }) {
  const map: Record<string, { icon: typeof CheckCircle2; text: string; cls: string }> = {
    VALID: { icon: CheckCircle2, text: version > 1 ? "Bản đính chính, đã xác thực" : "Hồ sơ gốc, chưa bị chỉnh sửa", cls: "text-success" },
    PENDING_ANCHOR: { icon: Clock, text: "Đang xác thực, thường mất khoảng 1 phút", cls: "text-warning" },
    FAILED: { icon: Clock, text: "Chưa xác thực xong, hệ thống đang thử lại", cls: "text-warning" },
    CHECKING: { icon: Clock, text: "Đang kiểm tra hồ sơ…", cls: "text-muted-foreground" },
  };
  const m = map[status];
  if (!m) return null;
  return (
    <p className={cn("mt-2.5 flex items-center gap-1.5 text-caption", m.cls)} role="status">
      <m.icon className="size-4" aria-hidden /> {m.text}
    </p>
  );
}

export default function PatientRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  useUnlocked();
  const rec = useSWR(["record", id], () => api.getRecord(id), {
    refreshInterval: (data) => (data && isAwaitingChain(data.record) ? 3000 : 0),
  });
  const record = rec.data?.record;
  const ver = useSWR(
    record ? ["verify", id, record.technical.dataHash, record.anchorStatus, record.technical.shredTxHash] : null,
    () => api.verifyRecord(id),
    { revalidateOnFocus: false, keepPreviousData: true },
  );
  const consents = useSWR("consents:mine", api.listMyConsents);
  const verification = ver.data?.verification.recordId.toLowerCase() === id.toLowerCase() ? ver.data.verification : undefined;
  const dec = useDecryptedRecord(record);
  const [now] = useState(() => Date.now());

  const viewers = useMemo(
    () =>
      (consents.data?.items ?? []).filter(
        (c) =>
          (c.status === "ACTIVE" || c.status === "PENDING") &&
          record &&
          (c.categoryBitmask & record.categoryBitmask) !== 0 &&
          new Date(c.expiresAt).getTime() > now &&
          c.doctor.id !== record.creatorDoctor.id,
      ),
    [consents.data, record, now],
  );

  if (rec.isLoading) return <DetailSkeleton />;
  if (rec.error || !record) {
    return (
      <>
        <TopBar title="Chi tiết hồ sơ" backHref="/patient" backLabel="Hồ sơ của tôi" />
        <ErrorState error={rec.error} title="Không mở được hồ sơ" onRetry={() => rec.mutate()} />
      </>
    );
  }

  const category = primaryCategory(record);
  const Icon = CATEGORY_ICONS[category];
  const shredded = record.anchorStatus === "SHREDDED";
  const integrity = shredded ? "SHREDDED" : integrityOf(dec, verification?.integrity);
  const tampered = integrity === "TAMPERED" || integrity === "HASH_MISMATCH";
  const title = dec.status === "ok" ? (fhirTitle(dec.resource) ?? categoryLabel(category)) : categoryLabel(category);
  const report = dec.status === "ok" && (dec.resource as { resourceType?: string }).resourceType === "DiagnosticReport" ? (dec.resource as DiagnosticReport) : null;
  const split = splitConclusion(report?.conclusion);
  const noKey = dec.status === "unavailable" && !shredded;
  const cannotOpen = dec.status === "error" && !dec.tampered;
  const shareable = !shredded && record.categoryBitmask !== Category.EMERGENCY_SUMMARY;

  let body: ReactNode;
  if (shredded) {
    body = (
      <section className="rounded-2xl border bg-card p-6 text-center">
        <Trash2 className="mx-auto mb-2 size-7 text-muted-foreground" aria-hidden />
        <p className="font-semibold">{record.facility.name} đã hủy hồ sơ này</p>
        {record.shredReason ? <p className="mt-1 text-base">Lý do: {SHRED_REASONS[record.shredReason]}.</p> : null}
        <p className="mt-1 text-base text-muted-foreground">Nội dung đã bị xóa vĩnh viễn lúc {formatDateTime(record.shreddedAt)}. Không ai đọc lại được.</p>
      </section>
    );
  } else if (tampered) {
    body = (
      <section role="alert" className="rounded-2xl border border-destructive/40 bg-destructive-soft p-4">
        <ShieldAlert className="mb-2 size-7 text-destructive" aria-hidden />
        <h2 className="text-base font-semibold text-[#991B1B]">Hồ sơ này khác với bản gốc bệnh viện đã ghi nhận</h2>
        <p className="mt-1 text-base leading-relaxed text-foreground">
          Đừng dùng hồ sơ này để mua thuốc hay điều trị. Hãy báo {record.facility.name} để được cấp lại bản đúng.
        </p>
        <p className="mt-2 text-caption text-muted-foreground">Nội dung đã được ẩn để tránh dùng nhầm.</p>
      </section>
    );
  } else if (noKey || cannotOpen) {
    body = (
      <section className="rounded-2xl border bg-card p-4">
        <KeyRound className="mb-2 size-7 text-primary" aria-hidden />
        <h2 className="text-base font-semibold">Điện thoại này chưa mở được hồ sơ của bạn</h2>
        <p className="mt-1 text-base leading-relaxed text-muted-foreground">
          Có thể bạn vừa đổi máy hoặc cài lại trình duyệt. Đăng nhập lại bằng mật khẩu, hoặc dùng mã QR khôi phục, để mở lại mọi hồ sơ như trước.
        </p>
        <Button asChild className="mt-4 w-full sm:w-auto">
          <Link href="/recovery">Khôi phục ngay</Link>
        </Button>
      </section>
    );
  } else if (dec.status !== "ok") {
    body = (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-28 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  } else if (report) {
    body = (
      <>
        <SummaryBox report={report} record={record} />
        <LabView report={report} record={record} advice={split.advice} conclusion={split.conclusion} />
      </>
    );
  } else {
    body = (
      <section className="rounded-2xl border bg-card p-4 sm:p-5">
        <FhirRecordView resource={dec.resource} hideTitle />
      </section>
    );
  }

  return (
    <div className={cn(shareable && "pb-24 md:pb-0")}>
      <TopBar title="Chi tiết hồ sơ" backHref="/patient" backLabel="Hồ sơ của tôi" />

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8">
      <div className="min-w-0">
      <section className="pb-1">
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1 text-caption font-semibold text-[#334155]">
          <Icon className="size-4" strokeWidth={1.75} aria-hidden />
          {categoryLabel(category)}
        </span>
        <h1 className="mt-3 mb-1.5 text-title font-bold break-anywhere">{tampered ? categoryLabel(category) : title}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {doctorName(record.creatorDoctor.fullName)} · {record.facility.name}
          <br />
          {formatDateTime(record.createdAt)}
        </p>
        {!tampered && !shredded ? <IntegrityLine status={integrity} version={record.version} /> : null}
      </section>

      {record.previousRecordId || record.nextRecordId ? (
        <div className="mt-4 space-y-1 rounded-2xl border border-info/30 bg-info-soft/50 px-4 py-2">
          {record.previousRecordId ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <p className="py-2.5">
                Đây là bản đính chính
                {record.amendmentReason ? <>. Lý do: “{record.amendmentReason.replace(/[.\s]+$/, "")}”</> : null}.
              </p>
              <Link className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline" href={`/patient/records/${record.previousRecordId}`}>
                Xem bản trước
              </Link>
            </div>
          ) : null}
          {record.nextRecordId ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <p className="py-2.5">Hồ sơ này đã có bản đính chính mới hơn.</p>
              <Link className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline" href={`/patient/records/${record.nextRecordId}`}>
                Xem bản mới nhất
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        {body}

        {record.hasAttachment && !shredded && !tampered && dec.status === "ok" ? (
          <section className="space-y-3 rounded-2xl border bg-card p-4">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Paperclip className="size-4 text-primary" aria-hidden /> Tệp đính kèm
            </h2>
            <AttachmentViewer record={record} />
          </section>
        ) : null}
      </div>
      </div>

      {/* Cột phải trên máy tính: chia sẻ, ai đang xem, kiểm chứng, thời hạn lưu trữ. */}
      <aside className="mt-4 space-y-4 lg:sticky lg:top-24 lg:mt-0">
        {shareable ? (
          <div className="fixed inset-x-0 bottom-[63px] z-30 border-t bg-card px-5 py-3 md:static md:border-0 md:bg-transparent md:p-0">
            <Button asChild size="lg" className="w-full rounded-xl font-semibold md:w-auto lg:w-full">
              <Link href="/patient/sharing">
                <Share2 aria-hidden /> Chia sẻ với bác sĩ
              </Link>
            </Button>
          </div>
        ) : null}

        {!shredded ? (
          <section className="rounded-2xl border bg-card">
            <div className="flex items-center justify-between px-4 pt-3.5 pb-1.5">
              <h2 className="text-base font-semibold">Ai có thể xem hồ sơ này</h2>
              <Link href="/patient/activity" className="flex min-h-11 items-center text-sm font-medium text-primary hover:text-primary-hover">
                Quản lý
              </Link>
            </div>
            <div className="flex items-center gap-3 px-4 py-2">
              <Avatar name={record.creatorDoctor.fullName} seed={record.creatorDoctor.id} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{doctorName(record.creatorDoctor.fullName)}</p>
                <p className="text-caption text-[#64748B]">Người tạo hồ sơ</p>
              </div>
            </div>
            {viewers.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-4 py-2">
                <Avatar name={c.doctor.fullName} seed={c.doctor.id} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{doctorName(c.doctor.fullName)}</p>
                  <p className="text-caption text-[#64748B]">
                    {c.doctor.facility?.name ?? "—"} · đến {formatDate(c.expiresAt).slice(0, 5)}
                  </p>
                </div>
                <RevokeConsentButton consent={c} />
              </div>
            ))}
            <div className="h-2" />
          </section>
        ) : null}

        <TechnicalDetails rows={verification ? verificationRows(verification) : [{ label: "Trạng thái", value: "Đang kiểm chứng…" }]}>
          {!shredded && dec.status === "ok" ? (
            <div className="mb-4">
              <FhirExportButton record={record} resource={dec.resource} />
            </div>
          ) : null}
          {!shredded ? (
            <QrCard
              value={verifyUrl(record.id)}
              title="Mã QR kiểm chứng"
              subtitle="Cơ sở y tế khác quét mã này để xác nhận hồ sơ là bản gốc."
              fileName={`kiem-chung-${record.id.slice(2, 10)}`}
              size={180}
              className="border-0 shadow-none"
            />
          ) : null}
        </TechnicalDetails>

        {!shredded ? (
          <section className="flex gap-3 rounded-2xl border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
            <Archive className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <p>
              {record.facility.name} lưu giữ hồ sơ này ít nhất {MIN_RECORD_RETENTION_YEARS} năm theo quy định về hồ sơ bệnh án. Nếu hồ sơ bị ghi
              nhầm cho bạn, hãy báo {record.facility.name} để được kiểm tra và xử lý.
            </p>
          </section>
        ) : null}
      </aside>
      </div>
    </div>
  );
}
