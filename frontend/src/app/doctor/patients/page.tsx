"use client";

import { Suspense, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { AlertTriangle, BadgeCheck, ChevronRight, Clock, Eye, FilePlus2, Lock, QrCode, Siren, UserRound } from "lucide-react";
import { EMERGENCY_EMPTY_TEXT_VI, EmergencySummarySchema, emptyReasonOf, type EmergencySummary } from "@healthchain/shared/fhir";
import { Avatar } from "@/components/Avatar";
import { EmptyListNote } from "@/components/FhirRecordView";
import { PatientPicker } from "@/components/PatientPicker";
import { QrCard } from "@/components/QrCard";
import { DetailSkeleton, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";
import { categoryLabel, doctorName, formatDate, genderAge } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { useLabSeries, type LabSeries } from "@/lib/hooks/useLabSeries";
import { doctorShareUrl } from "@/lib/navigation";
import { groupVisits, latestEmergencySummary, primaryCategory, visitTitle } from "@/lib/records";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const num = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const pad2 = (n: number) => String(n).padStart(2, "0");
const dayMonth = (d: Date) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;

/* ------------------------------------------------------------------ Mã QR của bác sĩ */

function MyShareQr() {
  const { user } = useUnlocked();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 rounded-xl">
          <QrCode aria-hidden /> Hiện mã QR của tôi
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mã QR để bệnh nhân chia sẻ hồ sơ</DialogTitle>
          <DialogDescription>Bệnh nhân quét mã này trên ứng dụng, chọn loại hồ sơ và thời hạn rồi xác nhận bằng mật khẩu.</DialogDescription>
        </DialogHeader>
        <QrCard value={doctorShareUrl(user.id)} title={doctorName(user.fullName)} subtitle={user.facility?.name} fileName="ma-qr-bac-si" />
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Tìm bệnh nhân */

function SearchPatients() {
  const router = useRouter();
  const params = useSearchParams();
  const records = useSWR(["records:doctor", ""], () => api.listRecords());
  // Bệnh nhân gần đây = những người có hồ sơ bạn được xem, theo lần cập nhật mới nhất.
  const recent = useMemo(() => {
    const seen = new Map<string, { id: string; fullName: string; last: string; count: number }>();
    for (const r of records.data?.items ?? []) {
      const p = seen.get(r.patient.id);
      if (p) {
        p.count++;
        if (r.createdAt > p.last) p.last = r.createdAt;
      } else seen.set(r.patient.id, { id: r.patient.id, fullName: r.patient.fullName, last: r.createdAt, count: 1 });
    }
    return [...seen.values()].sort((a, b) => b.last.localeCompare(a.last)).slice(0, 8);
  }, [records.data]);

  return (
    <>
      <PageHeader title="Bệnh nhân" description="Tra cứu bằng số CCCD hoặc quét mã QR trên điện thoại bệnh nhân." actions={<MyShareQr />} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="mb-4 text-lg font-semibold">Tìm bệnh nhân</h2>
          <PatientPicker
            autoFocus={!params.get("scan")}
            initialCccd={params.get("q") ?? ""}
            initialScan={params.get("scan") === "1"}
            onSelect={(p) => router.push(`/doctor/patients?id=${p.id}`)}
          />
        </section>

        <section aria-labelledby="recent-p">
          <h2 id="recent-p" className="mb-3 text-lg font-semibold">
            Bệnh nhân gần đây
          </h2>
          {records.isLoading ? (
            <ListSkeleton rows={3} />
          ) : recent.length === 0 ? (
            <div className="flex flex-col items-center rounded-2xl border border-dashed bg-card p-8 text-center text-base text-muted-foreground">
              <UserRound className="mb-2 size-8" strokeWidth={1.5} aria-hidden />
              Bệnh nhân có hồ sơ bạn tạo hoặc được chia sẻ sẽ hiện ở đây.
            </div>
          ) : (
            <ul className="divide-y divide-muted rounded-2xl border bg-card">
              {recent.map((p) => (
                <li key={p.id}>
                  <Link href={`/doctor/patients?id=${p.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-[#F8FAFC]">
                    <Avatar name={p.fullName} seed={p.id} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p.fullName}</span>
                      <span className="block text-caption text-muted-foreground">
                        {p.count} hồ sơ · cập nhật {formatDate(p.last)}
                      </span>
                    </span>
                    <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Tóm tắt bệnh nhân */

function Sparkline({ s }: { s: LabSeries }) {
  const vals = s.points.map((p) => p.value);
  if (vals.length < 2) return <span className="w-[120px]" aria-hidden />;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const step = 112 / (vals.length - 1);
  const ys = vals.map((v) => 28 - ((v - lo) / span) * 24);
  const high = s.interpretation && s.interpretation !== "Normal";
  return (
    <svg width="120" height="32" viewBox="0 0 120 32" role="img" aria-label={`${s.name}: ${vals.map((v) => num.format(v)).join(", ")}`}>
      <polyline points={ys.map((y, i) => `${4 + i * step},${y}`).join(" ")} fill="none" stroke={high ? "#C2410C" : "#0F766E"} strokeWidth="2" strokeLinejoin="round" />
      <circle cx={4 + (vals.length - 1) * step} cy={ys[ys.length - 1]} r="3" fill={high ? "#C2410C" : "#0F766E"} />
    </svg>
  );
}

function trendNote(s: LabSeries): string {
  const last = s.points[s.points.length - 1]!.value;
  const prev = s.points.length > 1 ? s.points[s.points.length - 2]!.value : null;
  const level = s.interpretation === "High" ? "Cao" : s.interpretation === "Low" ? "Thấp" : s.interpretation && s.interpretation !== "Normal" ? "Bất thường" : "Bình thường";
  if (prev === null) return level;
  const d = last - prev;
  if (Math.abs(d) < 1e-9) return `${level} · ổn định`;
  return `${level} · ${d > 0 ? "↑" : "↓"} ${num.format(Math.abs(d))}`;
}

function Metrics({ records }: { records: HealthRecordDto[] }) {
  const { series, loading } = useLabSeries(records);
  return (
    <section className="rounded-2xl border bg-card">
      <h2 className="px-5 pt-4 pb-2 text-base font-semibold">Chỉ số theo thời gian</h2>
      {loading ? (
        <div className="space-y-2 px-5 pb-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : series.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted-foreground">Chưa có kết quả xét nghiệm định lượng nào bạn được xem.</p>
      ) : (
        <ul>
          {series.map((s) => {
            const last = s.points[s.points.length - 1]!;
            const high = s.interpretation && s.interpretation !== "Normal";
            return (
              <li key={s.loinc} className="flex items-center gap-4 border-t border-muted px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  {s.referenceRange ? <p className="text-caption text-muted-foreground">Bình thường: {s.referenceRange}</p> : null}
                </div>
                {/* Màn hẹp bỏ đường xu hướng để tên chỉ số không bị bóp; số và xu hướng ↑↓ vẫn còn. */}
                <span className="hidden sm:contents">
                  <Sparkline s={s} />
                </span>
                <div className="w-[120px] text-right">
                  <p className={cn("text-base font-semibold tabular-nums", high ? "text-[#9A3412]" : "text-foreground")}>
                    {num.format(last.value)} <span className="text-caption font-normal text-muted-foreground">{s.unit}</span>
                  </p>
                  <p className="text-caption text-muted-foreground">{trendNote(s)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function useEmergencyFacts({ summary }: { summary: HealthRecordDto | null }) {
  const dec = useDecryptedRecord(summary);
  const parsed = dec.status === "ok" ? EmergencySummarySchema.safeParse(dec.resource) : null;
  const data: EmergencySummary | null = parsed?.success ? parsed.data : null;
  const waiting = !!summary && (dec.status === "idle" || dec.status === "decrypting");

  const none = <p className="text-sm text-muted-foreground">{summary ? "Không mở được thông tin cấp cứu." : "Bạn chưa được xem thông tin cấp cứu của bệnh nhân này."}</p>;
  return {
    bloodType: data?.bloodType ?? null,
    contact: data?.emergencyContact ?? null,
    allergyBar: data?.allergies.length ? (
      <div role="note" className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {data.allergies.map((a, i) => (
            <span key={i}>
              {i > 0 ? " · " : null}
              <strong>Dị ứng: {a.substance}</strong>
              {a.reaction ? ` (${a.reaction})` : ""}
            </span>
          ))}
        </span>
      </div>
    ) : data && emptyReasonOf(data, "allergies") === "UNKNOWN" ? (
      <div role="note" className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#FED7AA] bg-[#FFF7ED] px-4 py-3 text-sm text-[#9A3412]">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <strong>{EMERGENCY_EMPTY_TEXT_VI.allergies.UNKNOWN}</strong>
      </div>
    ) : null,
    sections: (
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="mb-2 text-base font-semibold">Bệnh nền</h2>
          {waiting ? (
            <Skeleton className="h-10 w-full" />
          ) : !data ? (
            none
          ) : data.chronicConditions.length ? (
            <ul className="divide-y divide-muted">
              {data.chronicConditions.map((c) => (
                <li key={c.code} className="py-2">
                  <p className="text-sm font-medium">{c.display}</p>
                  <p className="text-caption text-muted-foreground">ICD-10 {c.code}</p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyListNote s={data} list="chronicConditions" className="text-sm" />
          )}
        </section>
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="mb-2 text-base font-semibold">Thuốc đang dùng</h2>
          {waiting ? (
            <Skeleton className="h-10 w-full" />
          ) : !data ? (
            none
          ) : data.activeMedications.length ? (
            <ul className="divide-y divide-muted">
              {data.activeMedications.map((m, i) => (
                <li key={i} className="py-2">
                  <p className="text-sm font-medium">{m.medication}</p>
                  <p className="text-caption text-muted-foreground">{m.dosage}</p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyListNote s={data} list="activeMedications" className="text-sm" />
          )}
        </section>
      </div>
    ),
  };
}

function Visits({ records, denied, meId }: { records: HealthRecordDto[]; denied: number; meId: string }) {
  const visits = groupVisits(records.filter((r) => !r.nextRecordId));
  return (
    <section className="rounded-2xl border bg-card">
      <h2 className="px-5 pt-4 pb-2 text-base font-semibold">Các lần khám</h2>
      {visits.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted-foreground">Chưa có hồ sơ nào bạn được xem.</p>
      ) : (
        <ul>
          {visits.slice(0, 12).map((v) => {
            const first = v.records[0]!;
            const mine = first.creatorDoctor.id === meId;
            const title = visitTitle(v.records);
            // Tiêu đề đã nêu số hồ sơ thì không lặp lại.
            const showCount = v.records.length > 1 && !title.includes("hồ sơ");
            return (
              <li key={v.key} className="border-t border-muted">
                <Link href={`/doctor/records/${first.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-[#F8FAFC]">
                  <span className="w-12 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">{dayMonth(v.date)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {title}
                      {showCount ? <span className="font-normal text-muted-foreground"> · {v.records.length} hồ sơ</span> : null}
                    </span>
                    <span className="block truncate text-caption text-muted-foreground">
                      {v.facility} · {mine ? "Bạn" : doctorName(v.doctor)}
                      {first.accessMode === "EMERGENCY" ? " · mở khi cấp cứu" : ""}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {denied ? (
        <p className="flex items-start gap-2 border-t border-muted px-5 py-3 text-caption text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          {denied} hồ sơ khác bạn chưa được xem hoặc đã hết quyền. Hãy đề nghị bệnh nhân chia sẻ trên ứng dụng (quét mã QR của bạn).
        </p>
      ) : null}
    </section>
  );
}

function PatientSummary({ id }: { id: string }) {
  const { user } = useUnlocked();
  const patient = useSWR(["patient", id], () => api.getPatient(id));
  const records = useSWR(["records:doctor", id], () => api.listRecords({ patientId: id }));
  const items = useMemo(() => records.data?.items ?? [], [records.data]);
  const summary = useMemo(() => latestEmergencySummary(items), [items]);
  const facts = useEmergencyFacts({ summary });
  const cats = [...new Set(items.filter((r) => r.anchorStatus !== "SHREDDED").map(primaryCategory))];

  if (patient.isLoading) return <DetailSkeleton />;
  if (patient.error || !patient.data)
    return <ErrorState error={patient.error} title="Không tìm thấy bệnh nhân" onRetry={() => patient.mutate()} />;
  const p = patient.data.patient;

  return (
    <>
      <nav aria-label="Đường dẫn" className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Link href="/doctor/patients" className="inline-flex min-h-11 items-center hover:text-primary">
          Bệnh nhân
        </Link>
        <span aria-hidden>/</span>
        <span className="text-foreground">{p.fullName}</span>
      </nav>

      <section className="rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-start gap-4">
          <Avatar name={p.fullName} seed={p.id} size="xl" className="size-14 text-lg" />
          <div className="min-w-0 flex-1">
            <h1 className="text-title font-bold">{p.fullName}</h1>
            <p className="mt-0.5 text-sm text-[#334155]">
              {genderAge(p) ? `${genderAge(p)} · ` : ""}
              {facts.bloodType ? (
                <>
                  Nhóm máu <strong>{facts.bloodType}</strong>
                </>
              ) : (
                "Nhóm máu: chưa được xem"
              )}
              {facts.contact ? ` · Người liên hệ: ${facts.contact.name}` : ""}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
              {p.onChainStatus === "CONFIRMED" ? (
                <span className="inline-flex items-center gap-1 text-success">
                  <BadgeCheck className="size-4" aria-hidden /> Đã xác thực danh tính
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-warning">
                  <Clock className="size-4" aria-hidden /> Đang xác thực danh tính
                </span>
              )}
            </p>
            {cats.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
                <Eye className="size-4" aria-hidden />
                <span>Bạn xem được:</span>
                {cats.map((c) => (
                  <Badge key={c} variant="secondary" className="rounded-full px-2.5">
                    {categoryLabel(c)}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
          {/* Màn hẹp hơn 1280px: nút xuống hàng riêng, thẳng cột với tên, để tên và nhãn không bị bóp. */}
          <div className="flex flex-wrap gap-2 max-xl:w-full max-xl:sm:pl-[72px]">
            <Button asChild variant="outline" className="h-11 rounded-xl">
              <Link href={`/doctor?patientId=${p.id}`}>Toàn bộ hồ sơ</Link>
            </Button>
            <Button asChild variant="outline" className="h-11 rounded-xl border-[#FECACA] text-[#B91C1C] hover:bg-destructive-soft hover:text-[#B91C1C]">
              <Link href={`/doctor/emergency?patientId=${p.id}`}>
                <Siren aria-hidden /> Cấp cứu
              </Link>
            </Button>
            <Button asChild className="h-11 rounded-xl font-semibold">
              <Link href={`/doctor/records/new?patientId=${p.id}`}>
                <FilePlus2 aria-hidden /> Tạo hồ sơ mới
              </Link>
            </Button>
          </div>
        </div>
        {facts.allergyBar}
      </section>

      {records.isLoading ? (
        <div className="mt-5">
          <ListSkeleton rows={3} />
        </div>
      ) : records.error ? (
        <div className="mt-5">
          <ErrorState error={records.error} onRetry={() => records.mutate()} />
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            {facts.sections}
            <Metrics records={items} />
          </div>
          <div className="space-y-5">
            <Visits records={items} denied={records.data?.denied ?? 0} meId={user.id} />
            <TechnicalDetails
              rows={[
                { label: "Mã bệnh nhân", value: p.id, copy: p.id },
                { label: "Định danh ẩn danh (DID)", value: p.patientDidHash ?? "—", copy: p.patientDidHash },
                { label: "Ví bệnh nhân", value: p.walletAddress ?? "—", copy: p.walletAddress },
              ]}
            />
          </div>
        </div>
      )}
    </>
  );
}

function PatientsInner() {
  const id = useSearchParams().get("id");
  return id ? <PatientSummary key={id} id={id} /> : <SearchPatients />;
}

export default function DoctorPatientsPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <PatientsInner />
    </Suspense>
  );
}
