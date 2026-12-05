"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import type { LucideIcon } from "lucide-react";
import { Archive, ArrowRight, Building2, ClipboardCheck, Clock, Siren, Stethoscope, UserCheck } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { Panel, StatTile, TD, TH, THEAD_ROW } from "@/components/dashboard";
import { AllClear, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import * as api from "@/lib/api/endpoints";
import type { EmergencyRequestDto, FacilityDto, ManagedDoctor, StoredRecordItem } from "@/lib/api/types";
import { capitalize, categoryLabelsOf, doctorName, formatDate, formatDateTime } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const longDate = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });

type Todo = { key: string; icon: LucideIcon; tone: "orange" | "slate"; title: ReactNode; detail: string; cta: { label: string; href: string } };

function Pill({ tone, children }: { tone: "wait" | "ok" | "off"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap",
        tone === "wait" ? "bg-[#FFEDD5] text-[#9A3412]" : tone === "ok" ? "bg-[#DCFCE7] text-[#166534]" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function AuditTable({ items, showFacility }: { items: EmergencyRequestDto[]; showFacility: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className={THEAD_ROW}>
            <th className={cn(TH, "hidden sm:table-cell")}>Thời gian</th>
            <th className={cn(TH, "max-sm:pl-5")}>Bác sĩ mở → xác nhận</th>
            <th className={cn(TH, "hidden sm:table-cell")}>Lý do</th>
            <th className={TH}>Kết luận</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id} className="border-t border-muted align-top">
              <td className={cn(TD, "hidden whitespace-nowrap tabular-nums text-[#334155] sm:table-cell")}>{formatDateTime(a.createdAt)}</td>
              <td className={cn(TD, "max-sm:pl-5 sm:whitespace-nowrap")}>
                <div className="font-medium">{doctorName(a.requester.fullName)}</div>
                <div className="text-caption text-muted-foreground">→ {a.reviewer ? doctorName(a.reviewer.fullName) : "chưa xác nhận"}</div>
                <div className="text-caption text-muted-foreground tabular-nums sm:hidden">{formatDateTime(a.createdAt)}</div>
              </td>
              <td className={cn(TD, "hidden max-w-[320px] text-[#334155] sm:table-cell")}>
                <span className="line-clamp-2">{a.reason}</span>
                {showFacility ? <span className="text-caption text-muted-foreground">{a.facility.name}</span> : null}
              </td>
              <td className={TD}>{a.audited ? <Pill tone="ok">Đã hậu kiểm</Pill> : <Pill tone="wait">Chờ hậu kiểm</Pill>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FacilityTable({ items }: { items: FacilityDto[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className={THEAD_ROW}>
            <th className={TH}>Cơ sở</th>
            <th className={cn(TH, "hidden md:table-cell")}>Mã</th>
            <th className={cn(TH, "hidden text-right sm:table-cell")}>Bác sĩ</th>
            <th className={cn(TH, "hidden md:table-cell")}>Trực lãnh đạo</th>
            <th className={TH}>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {items.map((f) => (
            <tr key={f.id} className="border-t border-muted">
              <td className={TD}>
                <div className="font-medium">{f.name}</div>
                {f.address ? <div className="text-caption text-muted-foreground">{f.address}</div> : null}
                <div className="text-caption text-muted-foreground md:hidden">
                  {f.facilityCode} · {f.dutyLeader ? `Trực lãnh đạo: ${doctorName(f.dutyLeader.fullName)}` : "Chưa phân công trực lãnh đạo"}
                </div>
              </td>
              <td className={cn(TD, "hidden font-medium text-[#334155] md:table-cell")}>{f.facilityCode}</td>
              <td className={cn(TD, "hidden text-right tabular-nums sm:table-cell")}>{f.activeDoctors}</td>
              <td className={cn(TD, "hidden text-[#334155] md:table-cell")}>
                {f.dutyLeader ? doctorName(f.dutyLeader.fullName) : <span className="text-[#9A3412]">Chưa phân công</span>}
              </td>
              <td className={TD}>{f.isActive ? <Pill tone="ok">Hoạt động</Pill> : <Pill tone="off">Đình chỉ</Pill>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Nhãn trạng thái có nền màu, cùng kiểu Bàn làm việc của bác sĩ và cổng bệnh nhân. */
function StoredStatus({ record }: { record: StoredRecordItem }) {
  const [label, variant] = record.shreddedAt
    ? (["Đã hủy", "secondary"] as const)
    : record.anchorStatus === "ANCHORED"
      ? (["Đã xác thực", "success"] as const)
      : record.anchorStatus === "FAILED"
        ? (["Chưa xác thực được", "warning"] as const)
        : (["Đang xác thực", "warning"] as const);
  return (
    <Badge variant={variant} className="rounded-full px-2.5 font-semibold">
      {label}
    </Badge>
  );
}

function StoredRecordTable({ items }: { items: StoredRecordItem[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className={THEAD_ROW}>
            <th className={TH}>Bệnh nhân</th>
            <th className={cn(TH, "hidden sm:table-cell")}>Loại hồ sơ</th>
            <th className={cn(TH, "hidden xl:table-cell")}>Bác sĩ lập</th>
            <th className={cn(TH, "hidden sm:table-cell")}>Ngày lập</th>
            <th className={TH}>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className={cn("border-t border-muted", r.shreddedAt && "text-muted-foreground")}>
              <td className={TD}>
                <div className="font-medium whitespace-nowrap">{r.patient.fullName}</div>
                <div className="text-caption text-muted-foreground sm:hidden">
                  {categoryLabelsOf(r.categoryBitmask).join(", ")}
                  {r.version > 1 ? ` · Bản ${r.version}` : ""} · {formatDate(r.createdAt)}
                </div>
              </td>
              <td className={cn(TD, "hidden text-[#334155] sm:table-cell")}>
                {categoryLabelsOf(r.categoryBitmask).join(", ")}
                {r.version > 1 ? <span className="text-caption whitespace-nowrap text-muted-foreground"> · Bản {r.version}</span> : null}
              </td>
              <td className={cn(TD, "hidden whitespace-nowrap text-[#334155] xl:table-cell")}>{doctorName(r.creatorDoctor.fullName)}</td>
              <td className={cn(TD, "hidden whitespace-nowrap tabular-nums text-[#334155] sm:table-cell")}>{formatDate(r.createdAt)}</td>
              <td className={TD}>
                <StoredStatus record={r} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PRACTICE_ORDER: Record<ManagedDoctor["practiceStatus"], number> = { ACTIVE: 0, ENDED: 1, LICENSE_REVOKED: 2 };

/** Danh sách bác sĩ thu gọn ở cột phải (Quản lý bệnh viện): ai đang làm, ai trực lãnh đạo, ai chưa đọc được hồ sơ cơ sở. */
function DoctorRoster({ items }: { items: ManagedDoctor[] }) {
  const sorted = [...items].sort((a, b) => Number(b.isDutyLeader) - Number(a.isDutyLeader) || PRACTICE_ORDER[a.practiceStatus] - PRACTICE_ORDER[b.practiceStatus]);
  if (!sorted.length) return <p className="px-5 pb-5 text-sm text-muted-foreground">Chưa có bác sĩ nào. Thêm bác sĩ ở trang Bác sĩ.</p>;
  return (
    <ul className="divide-y divide-muted border-t">
      {sorted.slice(0, 6).map((d) => (
        <li key={d.id} className="flex items-center gap-3 px-5 py-3">
          <Avatar name={d.fullName} seed={d.id} size="md" />
          <div className="min-w-0 flex-1">
            <p className={cn("truncate text-sm font-medium", d.practiceStatus !== "ACTIVE" && "text-muted-foreground")}>{doctorName(d.fullName)}</p>
            <p className="truncate text-caption text-muted-foreground">
              {d.isDutyLeader
                ? "Trực lãnh đạo"
                : d.practiceStatus === "ACTIVE"
                  ? d.hasFacilityKey
                    ? "Đang làm việc"
                    : "Chưa được cấp quyền đọc hồ sơ"
                  : d.practiceStatus === "ENDED"
                    ? "Đã kết thúc làm việc"
                    : "Bị thu hồi giấy phép"}
            </p>
          </div>
          <span
            className={cn(
              "size-2 shrink-0 rounded-full",
              d.practiceStatus !== "ACTIVE" ? "bg-[#CBD5E1]" : d.hasFacilityKey ? "bg-[#22C55E]" : "bg-[#F97316]",
            )}
            aria-hidden
          />
        </li>
      ))}
      {sorted.length > 6 ? <li className="px-5 py-3 text-caption text-muted-foreground">và {sorted.length - 6} bác sĩ khác</li> : null}
    </ul>
  );
}

function ChainStatus() {
  const chain = useSWR("chain:info", api.getChainInfo, { refreshInterval: 30_000 });
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="mb-2 text-base font-semibold">Hệ thống xác thực hồ sơ</h2>
      {chain.isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : chain.error ? (
        <p className="flex items-center gap-2 text-sm font-medium text-destructive">
          <span className="size-2 rounded-full bg-destructive" aria-hidden /> Mất kết nối. Hồ sơ mới vẫn được lưu và sẽ xác thực khi kết nối lại.
        </p>
      ) : (
        <>
          <p className="flex items-center gap-2 text-sm font-medium text-[#166534]">
            <span className="size-2 rounded-full bg-[#22C55E]" aria-hidden /> Hoạt động bình thường
          </p>
          <p className="mt-1 text-caption text-muted-foreground">Hồ sơ mới được xác thực trong khoảng 1 phút. Tự kiểm tra lại mỗi 30 giây.</p>
        </>
      )}
    </section>
  );
}

export default function AdminHomePage() {
  const { user } = useUnlocked();
  const isAdmin = user.role === "ADMIN";
  const [today] = useState(() => longDate.format(new Date()));
  const facilities = useSWR(isAdmin ? "facilities" : null, api.listFacilities);
  const doctors = useSWR("doctors:managed", api.listManagedDoctors);
  const pending = useSWR(["audits", "pending"], () => api.listEmergencyAudits("pending"), { refreshInterval: 15_000 });
  const all = useSWR(["audits", "all"], () => api.listEmergencyAudits("all"));
  const records = useSWR(isAdmin ? null : ["stored-records", "all"], () => api.listStoredRecords("all"));

  const doctorItems = doctors.data?.items ?? [];
  const activeDoctors = doctors.data ? doctorItems.filter((d) => d.isActive).length : undefined;
  const facilityItems = facilities.data?.items ?? [];
  const waitingDoctors = doctorItems.filter((d) => d.onChainStatus === "PENDING" || d.onChainStatus === "FAILED");
  const missingKey = doctorItems.filter((d) => d.practiceStatus === "ACTIVE" && !d.hasFacilityKey);
  const pendingItems = pending.data?.items ?? [];
  const recordItems = records.data?.items ?? [];
  const storedCount = records.data ? recordItems.filter((r) => !r.shreddedAt).length : undefined;
  const shreddedCount = recordItems.filter((r) => r.shreddedAt).length;
  const ended = doctorItems.filter((d) => d.practiceStatus === "ENDED").length;
  const licenseRevoked = doctorItems.filter((d) => d.practiceStatus === "LICENSE_REVOKED").length;

  const todos: Todo[] = [];
  if (pendingItems.length)
    todos.push({
      key: "audit",
      icon: ClipboardCheck,
      tone: "orange",
      // Sở Y tế chỉ giám sát (hậu kiểm là việc của Quản lý bệnh viện) → câu chữ khác, không giục "hậu kiểm".
      title: isAdmin ? <>{pendingItems.length} lần mở cấp cứu các cơ sở chưa hậu kiểm</> : <>{pendingItems.length} lần mở cấp cứu chờ hậu kiểm</>,
      detail: pendingItems
        .slice(0, 3)
        .map((p) => (isAdmin ? `${p.facility.name} · mở lúc ${formatDateTime(p.createdAt)}` : `Mở lúc ${formatDateTime(p.createdAt)}`))
        .join(" · "),
      cta: { label: isAdmin ? "Giám sát" : "Hậu kiểm", href: "/admin/audits" },
    });
  if (!isAdmin && doctors.data && !doctorItems.some((d) => d.isDutyLeader))
    todos.push({
      key: "duty",
      icon: UserCheck,
      tone: "orange",
      title: <>Chưa phân công bác sĩ trực lãnh đạo</>,
      detail: "Các lần mở thông tin cấp cứu sẽ không có ai xác nhận trong ca trực cho tới khi phân công.",
      cta: { label: "Phân công", href: "/admin/doctors" },
    });
  if (!isAdmin && missingKey.length)
    todos.push({
      key: "key",
      icon: UserCheck,
      tone: "orange",
      title: <>{missingKey.length} bác sĩ chưa đọc được hồ sơ của bệnh viện</>,
      detail: missingKey
        .slice(0, 3)
        .map((d) => doctorName(d.fullName))
        .join(" · "),
      cta: { label: "Cấp quyền", href: "/admin/doctors" },
    });
  // Ghi nhận bác sĩ là việc của bệnh viện → Sở Y tế không cần xử lý mục này.
  if (!isAdmin && waitingDoctors.length)
    todos.push({
      key: "doctors",
      icon: Clock,
      tone: "slate",
      title: <>{waitingDoctors.length} bác sĩ chưa được ghi nhận xong</>,
      detail: waitingDoctors
        .slice(0, 3)
        .map((d) => doctorName(d.fullName))
        .join(" · "),
      cta: { label: "Xem danh sách", href: "/admin/doctors" },
    });

  const todoLoading = pending.isLoading || doctors.isLoading;

  return (
    <>
      <PageHeader
        title={isAdmin ? "Tổng quan hệ thống" : `Tổng quan ${user.facility?.name ?? "cơ sở"}`}
        description={
          <>
            {capitalize(today)}
            {!todoLoading && todos.length === 0 ? (
              <>
                {" · "}
                <AllClear>{isAdmin ? "Không có gì cần theo dõi" : "Không có việc cần xử lý"}</AllClear>
              </>
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {isAdmin ? (
          <>
            <StatTile
              icon={Building2}
              label="Cơ sở đang hoạt động"
              value={facilities.data ? facilityItems.filter((f) => f.isActive).length : undefined}
              sub={facilities.data && facilityItems.some((f) => !f.isActive) ? `${facilityItems.filter((f) => !f.isActive).length} đình chỉ` : undefined}
              href="/admin/facilities"
            />
            <StatTile
              icon={Stethoscope}
              label="Bác sĩ đang làm việc"
              value={activeDoctors}
              sub={licenseRevoked ? `${licenseRevoked} bị thu hồi giấy phép` : undefined}
              href="/admin/doctors"
            />
          </>
        ) : (
          <>
            <StatTile
              icon={Stethoscope}
              label="Bác sĩ đang làm việc"
              value={activeDoctors}
              sub={ended ? `${ended} đã kết thúc` : undefined}
              href="/admin/doctors"
            />
            <StatTile
              icon={Archive}
              label="Hồ sơ đang lưu trữ"
              value={storedCount}
              sub={shreddedCount ? `${shreddedCount} đã hủy` : undefined}
              href="/admin/records"
            />
          </>
        )}
        <StatTile icon={Siren} label="Lần mở cấp cứu" value={all.data?.items.length} href="/admin/audits" />
        <StatTile
          icon={ClipboardCheck}
          label={isAdmin ? "Chưa hậu kiểm" : "Chờ hậu kiểm"}
          value={pending.data?.items.length}
          alert={pendingItems.length > 0}
          href="/admin/audits"
        />
      </div>

      {todoLoading ? (
        <Skeleton className="mt-6 h-[72px] w-full rounded-2xl" />
      ) : todos.length ? (
        <section aria-labelledby="todo-h" className="mt-8">
          <h2 id="todo-h" className="mb-3 text-lg font-semibold">
            {isAdmin ? "Cần theo dõi" : "Cần xử lý"}
          </h2>
          <ul className="space-y-2.5">
            {todos.map((t) => (
              <li
                key={t.key}
                className={cn(
                  "flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3.5 sm:flex-nowrap",
                  t.tone === "orange" ? "border-[#FED7AA] bg-[#FFF7ED]" : "bg-card",
                )}
              >
                <span
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-xl",
                    t.tone === "orange" ? "bg-[#FFEDD5] text-[#9A3412]" : "bg-muted text-[#334155]",
                  )}
                >
                  <t.icon className="size-5" strokeWidth={1.75} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-medium">{t.title}</p>
                  <p className="truncate text-caption text-muted-foreground">{t.detail}</p>
                </div>
                <Link
                  href={t.cta.href}
                  className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  {t.cta.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Cột phụ chỉ đặt bên phải khi đủ rộng cho bảng; màn nhỏ hơn xếp xuống dưới thành 2 cột. */}
      <div className="mt-8 grid grid-cols-1 items-start gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          {isAdmin ? (
            <Panel id="fac-h" title="Cơ sở y tế" link={{ label: "Quản lý", href: "/admin/facilities" }}>
              {facilities.isLoading ? (
                <div className="px-5 pb-5">
                  <ListSkeleton rows={2} />
                </div>
              ) : facilities.error ? (
                <div className="px-5 pb-5">
                  <ErrorState error={facilities.error} onRetry={() => facilities.mutate()} />
                </div>
              ) : !facilityItems.length ? (
                <p className="px-5 pb-5 text-sm text-muted-foreground">Chưa có cơ sở y tế nào tham gia mạng lưới.</p>
              ) : (
                <FacilityTable items={facilityItems} />
              )}
            </Panel>
          ) : (
            <Panel id="rec-h" title="Hồ sơ lưu trữ gần đây" link={{ label: "Lưu trữ hồ sơ", href: "/admin/records" }}>
              {records.isLoading ? (
                <div className="px-5 pb-5">
                  <ListSkeleton rows={3} />
                </div>
              ) : records.error ? (
                <div className="px-5 pb-5">
                  <ErrorState error={records.error} onRetry={() => records.mutate()} />
                </div>
              ) : !recordItems.length ? (
                <p className="px-5 pb-5 text-sm text-muted-foreground">Bệnh viện chưa lưu trữ hồ sơ nào.</p>
              ) : (
                <StoredRecordTable items={recordItems.slice(0, 6)} />
              )}
            </Panel>
          )}

          <Panel id="audit-h" title={isAdmin ? "Giám sát cấp cứu" : "Hậu kiểm cấp cứu"} link={{ label: "Xem tất cả", href: "/admin/audits" }}>
            {all.isLoading ? (
              <div className="px-5 pb-5">
                <ListSkeleton rows={3} />
              </div>
            ) : all.error ? (
              <div className="px-5 pb-5">
                <ErrorState error={all.error} onRetry={() => all.mutate()} />
              </div>
            ) : !all.data?.items.length ? (
              <p className="px-5 pb-5 text-sm text-muted-foreground">Chưa có lần mở cấp cứu nào.</p>
            ) : (
              <AuditTable items={all.data.items.slice(0, 5)} showFacility={isAdmin} />
            )}
          </Panel>
        </div>

        <div className="grid items-start gap-5 md:max-[1359px]:grid-cols-2">
          {isAdmin ? (
            <section className="rounded-2xl border bg-card p-5">
              <h2 className="mb-3 text-base font-semibold">Bác sĩ trong mạng lưới</h2>
              <dl className="space-y-2 text-sm">
                {[
                  { label: "Đang làm việc", value: activeDoctors, dot: "bg-[#22C55E]" },
                  { label: "Đã kết thúc làm việc", value: doctors.data ? ended : undefined, dot: "bg-[#CBD5E1]" },
                  { label: "Bị thu hồi giấy phép", value: doctors.data ? licenseRevoked : undefined, dot: "bg-[#EF4444]" },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-2 text-[#334155]">
                      <span className={cn("size-2 rounded-full", row.dot)} aria-hidden /> {row.label}
                    </dt>
                    <dd className="tabular font-semibold">{row.value ?? "…"}</dd>
                  </div>
                ))}
              </dl>
              <Link href="/admin/doctors" className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
                Bác sĩ & giấy phép hành nghề <ArrowRight className="size-4" aria-hidden />
              </Link>
            </section>
          ) : (
            <Panel id="doc-h" title="Bác sĩ" link={{ label: "Quản lý", href: "/admin/doctors" }}>
              {doctors.isLoading ? (
                <div className="px-5 pb-5">
                  <ListSkeleton rows={2} />
                </div>
              ) : doctors.error ? (
                <div className="px-5 pb-5">
                  <ErrorState error={doctors.error} onRetry={() => doctors.mutate()} />
                </div>
              ) : (
                <DoctorRoster items={doctorItems} />
              )}
            </Panel>
          )}
          <ChainStatus />
        </div>
      </div>
    </>
  );
}
