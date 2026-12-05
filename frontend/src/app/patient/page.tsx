"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Bell, Check, ChevronRight, History, QrCode, RefreshCw, Share2, Siren, WifiOff } from "lucide-react";
import { Category, type CategoryKey } from "@healthchain/shared/constants";
import { EMERGENCY_EMPTY_TEXT_VI, emptyReasonOf, type EmergencyList, type EmergencySummary } from "@healthchain/shared/fhir";
import { Avatar } from "@/components/Avatar";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { fhirTitle } from "@/components/FhirRecordView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ConsentDto, HealthRecordDto } from "@/lib/api/types";
import { categoryLabel, doctorName, formatDateTime, genderAge } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { useEmergencySummary } from "@/lib/hooks/useEmergencySummary";
import { abnormalLabel, groupVisits, primaryCategory, visitTitle, type Visit } from "@/lib/records";
import { useSession } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type Filter = CategoryKey | "ALL";
const DAY_MS = 86_400_000;

const longDate = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });

/** Đầu trang trên máy tính: lời chào + thao tác chính (thay cho lời chào kiểu ứng dụng điện thoại). */
function DesktopHeader({ name, seed, alert }: { name: string; seed: string; alert: boolean }) {
  const [today] = useState(() => longDate.format(new Date()));
  return (
    <header className="hidden items-center gap-4 pb-2 lg:flex">
      <Avatar name={name} seed={seed} size="xl" />
      <div className="min-w-0 flex-1">
        <p className="text-title font-bold max-xl:text-xl">Xin chào, {name}</p>
        <p className="text-base text-muted-foreground first-letter:uppercase">{today}</p>
      </div>
      <Button asChild variant="outline" size="lg" className="relative min-w-11 rounded-xl max-xl:px-3">
        <Link href="/patient/activity" aria-label="Nhật ký">
          {/* Màn vừa: chỉ biểu tượng (mục Nhật ký đã có ở thanh bên) để lời chào không bị chật. */}
          <History aria-hidden /> <span className="hidden xl:inline">Nhật ký</span>
          {alert ? (
            <span className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-destructive" aria-label="Có thông báo mới" />
          ) : null}
        </Link>
      </Button>
      <Button asChild size="lg" className="rounded-xl font-semibold">
        <Link href="/patient/sharing">
          <Share2 aria-hidden /> Chia sẻ với bác sĩ
        </Link>
      </Button>
    </header>
  );
}

function Greeting({ name, seed, alert }: { name: string; seed: string; alert: boolean }) {
  return (
    <header className="flex items-center gap-3 pb-3 lg:hidden">
      <Avatar name={name} seed={seed} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="text-caption text-muted-foreground">Xin chào,</p>
        <p className="truncate text-lg leading-snug font-semibold">{name}</p>
      </div>
      <Link
        href="/patient/activity"
        aria-label={alert ? "Nhật ký, có thông báo mới" : "Nhật ký"}
        className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card text-[#334155] transition-colors hover:bg-muted"
      >
        <Bell className="size-5" strokeWidth={1.75} aria-hidden />
        {alert ? <span className="absolute top-2.5 right-[11px] size-2.5 rounded-full border-2 border-card bg-destructive" /> : null}
      </Link>
    </header>
  );
}

const listText = (data: EmergencySummary, list: EmergencyList, items: string[]) =>
  items.length ? items.join(", ") : EMERGENCY_EMPTY_TEXT_VI[list][emptyReasonOf(data, list)];

/** Thẻ sức khỏe: ai, bao nhiêu tuổi, nhóm máu và những điều bác sĩ cấp cứu cần biết trước tiên. */
function HealthCard({ name, info }: { name: string; info: string }) {
  const { summary, data, decrypted } = useEmergencySummary();
  if (!summary) {
    return (
      <section aria-label="Thẻ cấp cứu" className="rounded-2xl border border-dashed border-input bg-card p-4">
        <p className="text-caption font-medium text-muted-foreground">Thẻ cấp cứu</p>
        <p className="text-base leading-relaxed">Sẽ có sau lần khám đầu tiên. Bác sĩ ghi nhóm máu, dị ứng và bệnh nền của bạn vào đây.</p>
      </section>
    );
  }
  const loading = decrypted.status === "decrypting" || decrypted.status === "idle";
  const rows: [string, string][] = data
    ? [
        ["Dị ứng", listText(data, "allergies", data.allergies.map((a) => a.substance))],
        ["Bệnh nền", listText(data, "chronicConditions", data.chronicConditions.map((c) => c.display))],
        ["Thuốc đang dùng", listText(data, "activeMedications", data.activeMedications.map((m) => m.medication))],
      ]
    : [];
  return (
    <section aria-label="Thẻ cấp cứu" className="rounded-2xl bg-primary text-primary-foreground">
      <div className="flex items-start gap-3 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-[#CCFBF1]">Thẻ cấp cứu</p>
          <p className="truncate text-lg leading-snug font-semibold">{name}</p>
          {info ? <p className="text-sm text-[#CCFBF1]">{info}</p> : null}
        </div>
        <div className="shrink-0 rounded-xl bg-white/10 px-3 py-1.5 text-center">
          <p className="text-caption text-[#CCFBF1]">Nhóm máu</p>
          <p className="text-lg leading-tight font-bold">{data?.bloodType ?? "—"}</p>
        </div>
      </div>
      {data ? (
        <dl className="space-y-1.5 border-t border-white/15 px-4 py-3 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[132px_minmax(0,1fr)] gap-2">
              <dt className="text-[#CCFBF1]">{k}</dt>
              <dd className="font-medium break-anywhere">{v}</dd>
            </div>
          ))}
        </dl>
      ) : loading ? (
        <div className="space-y-2 border-t border-white/15 px-4 py-3">
          <Skeleton className="h-4 w-56 bg-white/25" />
          <Skeleton className="h-4 w-40 bg-white/25" />
        </div>
      ) : (
        <p className="border-t border-white/15 px-4 py-3 text-sm font-medium">Chưa mở được trên thiết bị này</p>
      )}
      <div className="px-4 pb-4">
        <Link
          href="/patient/emergency"
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card text-sm font-semibold text-primary transition-colors hover:bg-[#F0FDFA]"
        >
          <QrCode className="size-[18px]" strokeWidth={1.75} aria-hidden /> Mã QR cấp cứu
        </Link>
      </div>
    </section>
  );
}

/** Ô loại hồ sơ kiểu "lối tắt" của các cổng bệnh nhân: bấm để lọc, bấm lại để bỏ lọc. */
const TILE_ORDER: CategoryKey[] = ["GENERAL_EXAM", "LAB_RESULT", "IMAGING", "PRESCRIPTION", "IMMUNIZATION", "EMERGENCY_SUMMARY"];
const TILE_LABEL: Record<CategoryKey, string> = {
  GENERAL_EXAM: "Khám bệnh",
  LAB_RESULT: "Xét nghiệm",
  IMAGING: "Hình ảnh",
  PRESCRIPTION: "Đơn thuốc",
  IMMUNIZATION: "Tiêm chủng",
  EMERGENCY_SUMMARY: "Cấp cứu",
};

function CategoryTiles({ counts, value, onChange }: { counts: Record<CategoryKey, number>; value: Filter; onChange: (f: Filter) => void }) {
  return (
    <div role="group" aria-label="Lọc theo loại hồ sơ" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {TILE_ORDER.map((k) => {
        const Icon = CATEGORY_ICONS[k];
        const n = counts[k];
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            disabled={n === 0}
            title={categoryLabel(k)}
            onClick={() => onChange(on ? "ALL" : k)}
            className={cn(
              "flex min-h-14 items-center gap-3 rounded-xl border bg-card px-3 text-left text-foreground transition-colors hover:border-primary/40",
              "disabled:cursor-default disabled:border-dashed disabled:bg-transparent disabled:text-muted-foreground disabled:hover:border-border",
              on && "border-primary bg-primary-soft/50 text-primary-hover hover:border-primary"
            )}
          >
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-[9px]",
                on ? "bg-card text-primary" : n === 0 ? "text-muted-foreground" : "bg-muted text-[#334155]"
              )}
            >
              <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{TILE_LABEL[k]}</span>
            <span className="text-base font-semibold tabular">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

function SharingSummary({ consents, now }: { consents: ConsentDto[]; now: number }) {
  const active = consents.filter((c) => c.status === "ACTIVE" || c.status === "PENDING");
  if (!active.length) {
    return (
      <Link href="/patient/sharing" className="flex items-center gap-3 rounded-2xl border bg-card px-3.5 py-3 text-foreground hover:border-primary/40">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Chưa chia sẻ với bác sĩ nào</p>
          <p className="text-caption text-muted-foreground">Khi đi khám, quét mã QR của bác sĩ để chia sẻ</p>
        </div>
        <ChevronRight className="size-5 text-[#64748B]" strokeWidth={1.75} aria-hidden />
      </Link>
    );
  }
  const soon = active.filter((c) => new Date(c.expiresAt).getTime() - now < 3 * DAY_MS);
  const nearest = soon.reduce<ConsentDto | null>((a, c) => (!a || c.expiresAt < a.expiresAt ? c : a), null);
  let sub: ReactNode = "Bấm để xem hoặc thu hồi";
  if (nearest) {
    const days = Math.max(0, Math.ceil((new Date(nearest.expiresAt).getTime() - now) / DAY_MS));
    sub = (
      <span className="text-warning">
        {soon.length} quyền hết hạn {days === 0 ? "trong hôm nay" : `sau ${days} ngày`}
      </span>
    );
  }
  return (
    <Link href="/patient/activity" className="flex items-center gap-3 rounded-2xl border bg-card px-3.5 py-3 text-foreground hover:border-primary/40">
      <div className="flex">
        {active.slice(0, 3).map((c, i) => (
          <Avatar key={c.id} name={c.doctor.fullName} seed={c.doctor.id} size="sm" ring className={cn(i > 0 && "-ml-2.5")} />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Đang chia sẻ với {active.length} bác sĩ</p>
        <p className="text-caption text-muted-foreground">{sub}</p>
      </div>
      <ChevronRight className="size-5 text-[#64748B]" strokeWidth={1.75} aria-hidden />
    </Link>
  );
}

const TAMPERED_NOTE = "Có thể đã bị sửa, chưa nên dựa vào bản này";

function DocRow({ record }: { record: HealthRecordDto }) {
  const dec = useDecryptedRecord(record);
  const category = primaryCategory(record);
  const Icon = CATEGORY_ICONS[category];
  const shredded = record.anchorStatus === "SHREDDED";
  let title: ReactNode;
  let flag: ReactNode = null;
  if (shredded) title = <span className="text-muted-foreground">Hồ sơ đã hủy</span>;
  else if (dec.status === "ok") {
    title = fhirTitle(dec.resource) ?? categoryLabel(category);
    const abn = abnormalLabel(dec.resource);
    if (abn) flag = <Badge variant="warning">{abn}</Badge>;
    if (!dec.hashMatches) flag = <Badge variant="destructive">{TAMPERED_NOTE}</Badge>;
  } else if (dec.status === "error") {
    title = categoryLabel(category);
    flag = dec.tampered ? <Badge variant="destructive">{TAMPERED_NOTE}</Badge> : <Badge variant="secondary">Chưa mở được trên thiết bị này</Badge>;
  } else if (dec.status === "unavailable") title = categoryLabel(category);
  else title = <Skeleton className="h-4 w-40" />;

  return (
    <Link
      href={`/patient/records/${record.id}`}
      className={cn("flex min-h-12 items-center gap-2.5 border-t border-muted py-2 text-foreground transition-colors hover:text-primary-hover", shredded && "opacity-70")}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-[9px]",
          category === "EMERGENCY_SUMMARY" ? "bg-destructive-soft text-destructive" : "bg-muted text-[#334155]"
        )}
      >
        <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-medium break-anywhere">{title}</span>
        {record.nextRecordId || record.version > 1 || flag ? (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {record.nextRecordId ? (
              <Badge variant="secondary">Bản cũ, đã có bản đính chính</Badge>
            ) : record.version > 1 ? (
              <Badge>Đã đính chính</Badge>
            ) : null}
            {flag}
          </span>
        ) : null}
      </span>
      <ChevronRight className="size-[18px] shrink-0 text-[#64748B]" strokeWidth={1.75} aria-hidden />
    </Link>
  );
}

const MONTH = (d: Date) => `Th${d.getMonth() + 1}`;

function VisitCard({ visit }: { visit: Visit }) {
  return (
    <article className="rounded-2xl border bg-card px-3.5 pt-3.5 pb-1.5">
      <div className="flex items-center gap-3 pb-2">
        <div className="flex size-12 shrink-0 flex-col items-center justify-center rounded-xl bg-muted">
          <span className="text-lg leading-tight font-bold tabular">{String(visit.date.getDate()).padStart(2, "0")}</span>
          <span className="text-caption text-muted-foreground">{MONTH(visit.date)}</span>
        </div>
        <div className="min-w-0">
          <h3 className="text-base leading-snug font-semibold">{visitTitle(visit.records)}</h3>
          <p className="text-caption leading-snug text-muted-foreground">
            {visit.facility} · {doctorName(visit.doctor)}
          </p>
        </div>
      </div>
      {visit.records.map((r) => (
        <DocRow key={r.id} record={r} />
      ))}
    </article>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <span className="sr-only" role="status">
        Đang tải hồ sơ của bạn…
      </span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-2xl border bg-card p-3.5">
          <div className="flex items-center gap-3">
            <Skeleton className="size-12 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
          <Skeleton className="mt-4 h-8 w-full" />
        </div>
      ))}
    </div>
  );
}

function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const offline = error instanceof ApiError && error.status === 0;
  return (
    <div role="alert" className="flex flex-col items-center rounded-2xl border bg-card px-6 py-8 text-center">
      <WifiOff className="mb-3 size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden />
      <p className="font-semibold">Chưa tải được hồ sơ</p>
      <p className="mt-1 max-w-sm text-base text-muted-foreground">
        {offline ? "Điện thoại đang mất mạng hoặc mạng yếu. Hồ sơ của bạn vẫn an toàn, không bị mất." : `${errorMessage(error)} Hồ sơ của bạn vẫn an toàn.`}
      </p>
      <Button className="mt-4" onClick={onRetry}>
        <RefreshCw aria-hidden /> Thử lại
      </Button>
    </div>
  );
}

export default function PatientHomePage() {
  const { user } = useSession();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [year, setYear] = useState<number | null>(null);
  const [showOld, setShowOld] = useState(false);
  const { records } = useEmergencySummary();
  const audit = useSWR("audit:mine", api.getMyAudit, { refreshInterval: 15_000 });
  const consents = useSWR("consents:mine", api.listMyConsents, { refreshInterval: 30_000 });
  // Mốc thời gian cố định cho mỗi lần tải danh sách quyền (không gọi Date.now() trong render).
  const [now] = useState(() => Date.now());

  const activeEmergencies = audit.data?.emergencyAlerts.filter((a) => a.accessActive) ?? [];
  const all = useMemo(() => records.data?.items ?? [], [records.data]);
  const hasOld = all.some((r) => r.nextRecordId);

  const visible = useMemo(
    () => all.filter((r) => (filter === "ALL" || (r.categoryBitmask & Category[filter]) !== 0) && (showOld || !r.nextRecordId)),
    [all, filter, showOld]
  );
  const visits = useMemo(() => groupVisits(visible), [visible]);
  const years = useMemo(() => {
    const m = new Map<number, number>();
    for (const v of visits) m.set(v.date.getFullYear(), (m.get(v.date.getFullYear()) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [visits]);
  const activeYear = year !== null && years.some(([y]) => y === year) ? year : years[0]?.[0] ?? null;
  const shownVisits = visits.filter((v) => v.date.getFullYear() === activeYear);
  const counts = useMemo(() => {
    const live = all.filter((r) => !r.nextRecordId && r.anchorStatus !== "SHREDDED");
    return Object.fromEntries(TILE_ORDER.map((k) => [k, live.filter((r) => (r.categoryBitmask & Category[k]) !== 0).length])) as Record<
      CategoryKey,
      number
    >;
  }, [all]);
  const emergency = activeEmergencies[0];

  if (!user) return null;

  return (
    <div>
      <Greeting name={user.fullName} seed={user.id} alert={activeEmergencies.length > 0} />
      <DesktopHeader name={user.fullName} seed={user.id} alert={activeEmergencies.length > 0} />

      {emergency ? (
        <Link
          href="/patient/activity"
          role="alert"
          className="mb-3 flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive-soft px-4 py-3 text-foreground transition-colors hover:border-destructive/50 lg:mt-6 lg:mb-0"
        >
          <Siren className="size-5 shrink-0 text-destructive" aria-hidden />
          <span className="min-w-0 flex-1 text-sm leading-snug">
            <span className="font-semibold text-destructive">Thông tin cấp cứu của bạn đang được mở</span> · {doctorName(emergency.requesterName)},{" "}
            {emergency.facilityName}. Tự đóng lúc {formatDateTime(emergency.expiresAt)}.
          </span>
          <span className="hidden shrink-0 items-center gap-1 text-sm font-semibold text-destructive sm:flex">
            Xem nhật ký <ChevronRight className="size-4" aria-hidden />
          </span>
        </Link>
      ) : null}

      <div className="flex flex-col gap-5 lg:mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start xl:gap-8">
        {/* Cột phải trên máy tính lớn; laptop nhỏ xếp sau lịch sử khám; điện thoại nằm trên cùng. */}
        <aside className="space-y-3 lg:order-last xl:order-none xl:sticky xl:top-24 xl:col-start-2 xl:row-start-1">
          {records.data && all.length > 0 ? <HealthCard name={user.fullName} info={genderAge(user)} /> : null}
          {consents.data && all.length > 0 ? <SharingSummary consents={consents.data.items} now={now} /> : null}
        </aside>

        <section aria-labelledby="history-h" className="space-y-3 xl:col-start-1 xl:row-start-1">
          {all.length > 0 ? <CategoryTiles counts={counts} value={filter} onChange={setFilter} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-3 pb-1">
            <h1 id="history-h" className="min-w-0 text-lg font-bold lg:text-xl">
              {filter === "ALL" ? "Lịch sử khám chữa bệnh" : categoryLabel(filter)}
              {years.length === 1 ? (
                <span className="block text-base font-normal text-muted-foreground sm:ml-2 sm:inline">
                  <span className="hidden sm:inline">· </span>
                  {years[0]![1]} lần khám năm {years[0]![0]}
                </span>
              ) : null}
            </h1>
            <div className="flex items-center gap-4">
              {filter !== "ALL" ? (
                <button type="button" onClick={() => setFilter("ALL")} className="min-h-11 text-sm font-semibold text-primary hover:underline">
                  Xem tất cả
                </button>
              ) : null}
              {hasOld ? (
                <button
                  type="button"
                  aria-pressed={showOld}
                  onClick={() => setShowOld((v) => !v)}
                  className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
                >
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-[5px] border border-input bg-card",
                      showOld && "border-primary bg-primary text-primary-foreground"
                    )}
                    aria-hidden
                  >
                    {showOld ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                  </span>
                  Hiện cả bản cũ
                </button>
              ) : null}
            </div>
          </div>

          {records.isLoading ? (
            <HomeSkeleton />
          ) : records.error ? (
            <LoadError error={records.error} onRetry={() => records.mutate()} />
          ) : all.length === 0 ? (
            <div className="space-y-3">
              <EmptyCard />
            </div>
          ) : (
            <>
              {years.length > 1 ? (
                <div
                  role="tablist"
                  aria-label="Chọn năm"
                  className="grid gap-1 rounded-xl bg-border p-1 lg:w-fit lg:min-w-[320px]"
                  style={{ gridTemplateColumns: `repeat(${Math.min(years.length, 3)}, minmax(0, 1fr))` }}
                >
                  {years.map(([y, n]) => (
                    <button
                      key={y}
                      type="button"
                      role="tab"
                      aria-selected={y === activeYear}
                      onClick={() => setYear(y)}
                      className={cn(
                        "min-h-11 rounded-[9px] text-sm tabular transition-colors lg:px-5",
                        y === activeYear ? "bg-card font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,.1)]" : "text-[#334155] hover:bg-card/60"
                      )}
                    >
                      {y} · {n} lần
                    </button>
                  ))}
                </div>
              ) : null}
              {shownVisits.length === 0 ? (
                <p className="rounded-2xl border border-dashed bg-card p-6 text-center text-muted-foreground">Không có hồ sơ thuộc loại này.</p>
              ) : (
                <div className="space-y-3 pt-1">
                  {shownVisits.map((v) => (
                    <VisitCard key={v.key} visit={v} />
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function EmptyCard() {
  return (
    <>
      <section aria-label="Thẻ cấp cứu" className="rounded-2xl border border-dashed border-input bg-card p-4">
        <p className="text-caption font-medium text-muted-foreground">Thẻ cấp cứu</p>
        <p className="text-base leading-relaxed">Sẽ có sau lần khám đầu tiên. Bác sĩ ghi nhóm máu, dị ứng và bệnh nền của bạn vào đây.</p>
      </section>
      <div className="flex flex-col items-center rounded-2xl border bg-card px-6 py-8 text-center">
        <p className="text-lg font-semibold">Chưa có hồ sơ nào</p>
        <p className="mt-1 max-w-sm text-base text-muted-foreground">
          Sau mỗi lần khám ở bệnh viện dùng HealthChain, hồ sơ sẽ tự xuất hiện ở đây. Bạn không cần tải lên gì cả.
        </p>
        <Button asChild className="mt-5">
          <Link href="/patient/account">
            <QrCode aria-hidden /> Hiện mã của tôi cho bác sĩ
          </Link>
        </Button>
      </div>
    </>
  );
}
