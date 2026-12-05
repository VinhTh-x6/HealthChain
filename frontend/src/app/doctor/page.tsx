"use client";

import { Suspense, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import type { LucideIcon } from "lucide-react";
import { Clock, FilePen, Lock, Search, Share2, ShieldAlert, Siren, Users, X } from "lucide-react";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { StatTile } from "@/components/dashboard";
import { fhirTitle } from "@/components/FhirRecordView";
import { AllClear, EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { PatientQuickSearch } from "@/components/doctor/PatientQuickSearch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import * as api from "@/lib/api/endpoints";
import type { EmergencyListItem, HealthRecordDto } from "@/lib/api/types";
import { capitalize, categoryLabel, doctorName, formatDate, formatDateTime } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { abnormalLabel, primaryCategory } from "@/lib/records";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type Scope = "all" | "mine" | "shared";
const SCOPES: Array<{ id: Scope; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "mine", label: "Do tôi lập" },
  { id: "shared", label: "Được chia sẻ" },
];

const ACCESS_LABEL: Record<HealthRecordDto["accessMode"], string> = {
  OWNER: "Chủ hồ sơ",
  CREATOR: "Người lập hồ sơ",
  FACILITY: "Bệnh viện lưu trữ",
  CONSENT: "Được chia sẻ",
  EMERGENCY: "Cấp cứu",
};

const longDate = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });

function matches(r: HealthRecordDto, scope: Scope, q: string) {
  if (scope === "mine" && r.accessMode !== "CREATOR") return false;
  if (scope === "shared" && (r.accessMode === "CREATOR" || r.accessMode === "FACILITY")) return false;
  if (!q) return true;
  return `${r.patient.fullName} ${r.facility.name} ${r.creatorDoctor.fullName}`.toLowerCase().includes(q);
}

/* ------------------------------------------------------------------ Việc cần làm */

type Task = { key: string; tone: "red" | "amber" | "slate"; icon: LucideIcon; title: ReactNode; detail: string; cta?: { label: string; href: string } };

function buildTasks(emergencies: EmergencyListItem[], records: HealthRecordDto[], userId: string, now: number): Task[] {
  const tasks: Task[] = [];
  for (const e of emergencies) {
    const live = e.accessActive && new Date(e.expiresAt).getTime() > now;
    if (e.canReview) {
      tasks.push({
        key: `ap-${e.id}`,
        tone: "red",
        icon: Siren,
        title: (
          <>
            <span className="font-bold text-[#B91C1C]">Cấp cứu:</span> {doctorName(e.requester.fullName)} đã mở thông tin cấp cứu của {e.patient.fullName}, cần bạn (trực lãnh đạo) xác nhận
          </>
        ),
        detail: `${e.reason} · ${e.facility.name} · mở lúc ${formatDateTime(e.createdAt)}`,
        cta: { label: "Xem và xác nhận", href: "/doctor/emergency" },
      });
    } else if (e.isMine && live) {
      tasks.push({
        key: `op-${e.id}`,
        tone: "red",
        icon: Siren,
        title: <>Bạn đang mở thông tin cấp cứu của {e.patient.fullName}</>,
        detail: `Tự đóng lúc ${formatDateTime(e.expiresAt)}`,
        cta: { label: "Xem thông tin cấp cứu", href: "/doctor/emergency" },
      });
    }
  }
  const mine = records.filter((r) => r.creatorDoctor.id === userId);
  const failed = mine.filter((r) => r.anchorStatus === "FAILED").length;
  const pending = mine.filter((r) => r.anchorStatus === "PENDING_ANCHOR").length;
  if (failed)
    tasks.push({
      key: "failed",
      tone: "amber",
      icon: ShieldAlert,
      title: <>{failed} hồ sơ bạn tạo chưa xác thực được</>,
      detail: "Hệ thống đang tự thử lại. Nếu kéo dài, hãy báo bộ phận công nghệ thông tin của bệnh viện.",
    });
  if (pending)
    tasks.push({
      key: "pending",
      tone: "slate",
      icon: Clock,
      title: <>{pending} hồ sơ bạn vừa tạo đang chờ xác thực</>,
      detail: "Thường mất khoảng 1 phút. Bệnh nhân vẫn xem được hồ sơ trong lúc chờ.",
    });
  return tasks;
}

const TONE: Record<Task["tone"], { row: string; icon: string }> = {
  red: { row: "border-[#FECACA] bg-[#FEF2F2]", icon: "bg-[#FEE2E2] text-[#B91C1C]" },
  amber: { row: "border-[#FDE68A] bg-[#FFFBEB]", icon: "bg-[#FEF3C7] text-[#B45309]" },
  slate: { row: "border-border bg-card", icon: "bg-muted text-[#334155]" },
};

function Tasks({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return null;
  return (
    <section aria-labelledby="todo-h" className="mt-8">
      <div className="mb-3 flex items-center gap-2">
        <h2 id="todo-h" className="text-lg font-semibold">
          Việc cần làm
        </h2>
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-caption font-medium text-[#334155]">{tasks.length} việc</span>
      </div>
      <ul className="space-y-2.5">
        {tasks.map((t) => (
          <li key={t.key} className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3.5 sm:flex-nowrap", TONE[t.tone].row)}>
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", TONE[t.tone].icon)}>
              <t.icon className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-medium">{t.title}</p>
              <p className="truncate text-caption text-muted-foreground">{t.detail}</p>
            </div>
            {t.cta ? (
              <Button asChild className={cn("rounded-xl", t.tone === "red" && "bg-[#DC2626] hover:bg-[#B91C1C]")}>
                <Link href={t.cta.href}>{t.cta.label}</Link>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ Bảng hồ sơ */

/** Nhãn trạng thái có nền màu (cùng kiểu cổng bệnh nhân) để lỗi nghiêm trọng nổi lên khi nhìn lướt. */
function StatusBadge({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted"; children: ReactNode }) {
  const variant = ({ ok: "success", warn: "warning", bad: "destructive", muted: "secondary" } as const)[tone];
  return (
    <Badge variant={variant} className="rounded-full px-2.5 font-semibold">
      {tone === "bad" ? <ShieldAlert aria-hidden /> : null}
      {children}
    </Badge>
  );
}

function RecordRow({ record }: { record: HealthRecordDto }) {
  const dec = useDecryptedRecord(record);
  const cat = primaryCategory(record);
  const Icon = CATEGORY_ICONS[cat];
  const shredded = record.anchorStatus === "SHREDDED";
  const tampered = dec.status === "error" || (dec.status === "ok" && !dec.hashMatches);
  const flag = dec.status === "ok" ? abnormalLabel(dec.resource) : null;
  const href = `/doctor/records/${record.id}`;

  let title: ReactNode;
  if (shredded) title = <span className="text-muted-foreground">Hồ sơ đã hủy</span>;
  // Dữ liệu không còn đáng tin nên không hiện nội dung; lỗi do nhãn đỏ ở cột Trạng thái báo.
  else if (tampered) title = <span className="text-muted-foreground">Không mở được nội dung</span>;
  else if (dec.status === "ok") title = fhirTitle(dec.resource) ?? categoryLabel(cat);
  else if (dec.status === "unavailable")
    title = (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Lock className="size-4" aria-hidden /> {categoryLabel(cat)}
      </span>
    );
  else title = <Skeleton className="h-4 w-44" />;

  const status = shredded ? (
    <StatusBadge tone="muted">Đã hủy</StatusBadge>
  ) : tampered ? (
    <StatusBadge tone="bad">Dữ liệu bị sửa đổi</StatusBadge>
  ) : record.anchorStatus === "ANCHORED" ? (
    <StatusBadge tone="ok">Đã xác thực</StatusBadge>
  ) : record.anchorStatus === "FAILED" ? (
    <StatusBadge tone="warn">Chưa xác thực được</StatusBadge>
  ) : (
    <StatusBadge tone="warn">Đang xác thực</StatusBadge>
  );

  return (
    <tr className={cn("group border-t border-muted align-middle hover:bg-[#F8FAFC]", shredded && "opacity-70", tampered && "bg-destructive-soft/40")}>
      <td className="hidden py-3 pr-3 pl-5 md:table-cell">
        <Link href={`/doctor/patients?id=${record.patient.id}`} className="relative z-10 font-medium whitespace-nowrap text-foreground hover:text-primary hover:underline">
          {record.patient.fullName}
        </Link>
      </td>
      <td className="max-w-[340px] py-3 pr-3 pl-5 md:pl-3">
        <Link href={href} className="block font-medium text-foreground after:absolute after:inset-0 hover:text-primary">
          <span className="line-clamp-1">{title}</span>
        </Link>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-caption text-muted-foreground">
          <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
          {/* Màn hẹp ẩn bớt cột: thông tin của cột bị ẩn chuyển xuống dòng phụ này. */}
          <span className="md:hidden">{record.patient.fullName} ·</span>
          {categoryLabel(cat)}
          {record.version > 1 ? <> · Bản {record.version}</> : null}
          {record.accessMode !== "CREATOR" ? (
            <span className={cn("xl:hidden", record.accessMode === "EMERGENCY" && "font-medium text-[#B91C1C]")}>· {ACCESS_LABEL[record.accessMode]}</span>
          ) : null}
          <span className="tabular-nums sm:hidden">· {formatDate(record.createdAt)}</span>
          {flag ? (
            <Badge variant="warning" className="ml-1 rounded-full px-2 py-px font-semibold">
              Bất thường
            </Badge>
          ) : null}
        </span>
      </td>
      <td className="hidden px-3 py-3 text-sm whitespace-nowrap text-[#334155] xl:table-cell">
        {record.accessMode === "EMERGENCY" ? (
          <span className="font-medium text-[#B91C1C]">Cấp cứu</span>
        ) : record.accessMode === "CREATOR" ? (
          <span className="text-muted-foreground">{ACCESS_LABEL.CREATOR}</span>
        ) : (
          ACCESS_LABEL[record.accessMode]
        )}
        {record.accessMode !== "CREATOR" ? <div className="text-caption text-muted-foreground">{doctorName(record.creatorDoctor.fullName)}</div> : null}
      </td>
      <td className="hidden px-3 py-3 text-sm whitespace-nowrap tabular-nums text-[#334155] sm:table-cell">{formatDate(record.createdAt)}</td>
      <td className="py-3 pr-5 pl-3">{status}</td>
    </tr>
  );
}

function RecordTable({ items }: { items: HealthRecordDto[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full text-left">
        <thead>
          <tr className="bg-muted/40 text-caption text-muted-foreground">
            <th className="hidden py-3 pr-3 pl-5 font-medium md:table-cell">Bệnh nhân</th>
            <th className="py-3 pr-3 pl-5 font-medium md:pl-3">Hồ sơ</th>
            <th className="hidden px-3 py-3 font-medium whitespace-nowrap xl:table-cell">Quyền xem</th>
            <th className="hidden px-3 py-3 font-medium sm:table-cell">Ngày</th>
            <th className="py-3 pr-5 pl-3 font-medium">Trạng thái</th>
          </tr>
        </thead>
        <tbody className="[&_tr]:relative">
          {items.map((r) => (
            <RecordRow key={r.id} record={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ Trang */

function DoctorDesk() {
  const { user } = useUnlocked();
  const params = useSearchParams();
  const patientId = params.get("patientId") ?? undefined;
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState("");
  const [today] = useState(() => longDate.format(new Date()));
  const { data, error, isLoading, mutate } = useSWR(["records:doctor", patientId ?? ""], () => api.listRecords(patientId ? { patientId } : {}));

  const emergencies = useSWR(patientId ? null : "emergency:list", api.listEmergencies, { refreshInterval: 15_000 });
  const [now] = useState(() => Date.now());

  const all = useMemo(() => data?.items ?? [], [data]);
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((r) => matches(r, scope, q));
  }, [all, scope, query]);
  const patientName = patientId ? all.find((r) => r.patient.id === patientId)?.patient.fullName : undefined;
  const tasks = patientId ? [] : buildTasks(emergencies.data?.items ?? [], all, user.id, now);
  const counts = data
    ? {
        mine: all.filter((r) => r.accessMode === "CREATOR").length,
        shared: all.filter((r) => matches(r, "shared", "")).length,
        patients: new Set(all.map((r) => r.patient.id)).size,
      }
    : undefined;
  const liveEmergencies = emergencies.data
    ? emergencies.data.items.filter(
        (e) => e.canReview || (e.isMine && e.accessActive && new Date(e.expiresAt).getTime() > now),
      )
    : undefined;
  const toApprove = liveEmergencies?.filter((e) => e.canReview).length ?? 0;
  const tasksLoading = !patientId && emergencies.isLoading;

  const table = (
    <section aria-labelledby="recent-h" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="recent-h" className="text-lg font-semibold">
          {patientId ? "Hồ sơ bạn được xem" : "Hồ sơ gần đây"}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Lọc hồ sơ" className="flex rounded-xl bg-muted p-1">
            {SCOPES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={scope === s.id}
                onClick={() => setScope(s.id)}
                className={cn(
                  "min-h-9 rounded-lg px-3.5 text-sm font-medium text-muted-foreground transition-colors",
                  scope === s.id && "bg-card text-foreground shadow-sm",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
          <label className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-input bg-card px-3 text-muted-foreground focus-within:border-primary sm:w-56">
            <Search className="size-4 shrink-0" aria-hidden />
            <input
              type="search"
              aria-label="Lọc theo tên bệnh nhân, cơ sở, bác sĩ"
              placeholder="Lọc theo tên, cơ sở…"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </div>

      {data?.denied ? (
        <div role="status" className="mb-3 flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-soft/70 p-4 text-base">
          <Lock className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <p>
            <strong>{data.denied} hồ sơ</strong> không còn hiển thị vì quyền xem đã hết hạn, bị bệnh nhân thu hồi hoặc chứng chỉ hành nghề không còn hiệu lực.
          </p>
        </div>
      ) : null}

      {isLoading ? (
        <ListSkeleton rows={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={all.length ? "Không có hồ sơ phù hợp" : "Chưa có hồ sơ nào"}
          description={all.length ? "Thử đổi bộ lọc hoặc từ khóa." : "Tìm bệnh nhân để tạo hồ sơ mới, hoặc chờ bệnh nhân chia sẻ hồ sơ với bạn."}
          action={
            <Button asChild variant="outline">
              <Link href="/doctor/patients">
                <Search aria-hidden /> Tìm bệnh nhân
              </Link>
            </Button>
          }
        />
      ) : (
        <RecordTable items={items} />
      )}
    </section>
  );

  return (
    <>
      <PageHeader
        title={patientId ? `Hồ sơ của ${patientName ?? "bệnh nhân"}` : "Bàn làm việc"}
        description={
          <>
            {capitalize(today)}
            {user.facility ? ` · ${user.facility.name}` : ""}
            {!patientId && !tasksLoading && tasks.length === 0 ? (
              <>
                {" · "}
                <AllClear>Không có việc cần xử lý</AllClear>
              </>
            ) : null}
          </>
        }
        actions={patientId ? undefined : <PatientQuickSearch />}
      />

      {patientId ? (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border bg-accent px-4 py-2 text-base">
            Đang xem hồ sơ của <strong>{patientName ?? "bệnh nhân đã chọn"}</strong>
            <Button asChild variant="ghost" size="sm" className="ml-auto">
              <Link href="/doctor">
                <X aria-hidden /> Bỏ lọc
              </Link>
            </Button>
            <Button asChild size="sm" className="rounded-lg">
              <Link href={`/doctor/records/new?patientId=${patientId}`}>Tạo hồ sơ cho bệnh nhân này</Link>
            </Button>
          </div>
          {table}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatTile icon={FilePen} label="Hồ sơ do tôi lập" value={counts?.mine} selected={scope === "mine"} onClick={() => setScope(scope === "mine" ? "all" : "mine")} />
            <StatTile
              icon={Share2}
              label="Được chia sẻ với tôi"
              value={counts?.shared}
              selected={scope === "shared"}
              onClick={() => setScope(scope === "shared" ? "all" : "shared")}
            />
            <StatTile icon={Users} label="Bệnh nhân" value={counts?.patients} href="/doctor/patients" />
            <StatTile
              icon={Siren}
              label="Ca cấp cứu đang mở"
              value={liveEmergencies?.length}
              sub={toApprove ? `${toApprove} chờ bạn xác nhận` : undefined}
              alert={toApprove > 0}
              href="/doctor/emergency"
            />
          </div>

          {tasksLoading ? <Skeleton className="mt-8 h-[76px] w-full rounded-2xl" /> : <Tasks tasks={tasks} />}

          <div className="mt-8">{table}</div>
        </>
      )}
    </>
  );
}

export default function DoctorHomePage() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} />}>
      <DoctorDesk />
    </Suspense>
  );
}
