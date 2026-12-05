"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import type { LucideIcon } from "lucide-react";
import { Clock, Lock, Plus, ShieldCheck, Siren, Trash2, UserRoundX } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { RevokeConsentButton } from "@/components/RevokeConsentButton";
import { ErrorState, ListSkeleton } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import * as api from "@/lib/api/endpoints";
import type { AuditLogItem, ConsentDto, EmergencyAlert } from "@/lib/api/types";
import { categoryLabelsOf, doctorName, formatDate, formatDateTime, quoteReason, shortHash } from "@/lib/format";
import { cn } from "@/lib/utils";

type Tab = "views" | "grants";
const DAY_MS = 86_400_000;

const isLive = (c: ConsentDto) => c.status === "ACTIVE" || c.status === "PENDING";

function durationLabel(from: string, to: string): string {
  const days = Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS);
  if (days < 1) {
    const h = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 3_600_000));
    return `${h} giờ`;
  }
  return `${days} ngày`;
}

/** "Hôm nay, 09:15" · "03/12, 21:40" — mốc thời gian ngắn như trên điện thoại. */
function when(iso: string, now: number): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const time = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `Hôm nay, ${time}`;
  const y = new Date(now - DAY_MS);
  if (d.toDateString() === y.toDateString()) return `Hôm qua, ${time}`;
  return d.getFullYear() === today.getFullYear() ? `${p(d.getDate())}/${p(d.getMonth() + 1)}, ${time}` : formatDateTime(iso);
}

function dayHeading(iso: string, now: number): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date(now).toDateString()) return "Hôm nay";
  if (d.toDateString() === new Date(now - DAY_MS).toDateString()) return "Hôm qua";
  return formatDate(iso);
}

interface TimelineEvent {
  key: string;
  at: string;
  icon: LucideIcon;
  tone: string;
  title: string;
  detail: ReactNode;
  pending?: boolean;
}

function buildEvents(consents: ConsentDto[], alerts: EmergencyAlert[], logs: AuditLogItem[]): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  for (const c of consents) {
    const name = doctorName(c.doctor.fullName);
    const cats = categoryLabelsOf(c.categoryBitmask).join(", ");
    out.push({
      key: `g-${c.id}`,
      at: c.createdAt,
      icon: Plus,
      tone: "bg-success-soft text-success",
      title: `Bạn cho phép ${name} xem hồ sơ`,
      detail: `${cats} · ${durationLabel(c.createdAt, c.expiresAt)}`,
      pending: c.status === "PENDING" || c.technical.onChainStatus === "PENDING",
    });
    if (c.status === "REVOKED" && c.revokedAt) {
      out.push({
        key: `r-${c.id}`,
        at: c.revokedAt,
        icon: Lock,
        tone: "bg-destructive-soft text-[#B91C1C]",
        title: `Bạn thu hồi quyền xem ${cats} của ${name}`,
        detail: "Bác sĩ không còn mở được các hồ sơ này.",
        pending: !c.technical.revokeTxHash,
      });
    }
    if (c.status === "EXPIRED") {
      out.push({
        key: `e-${c.id}`,
        at: c.expiresAt,
        icon: Clock,
        tone: "bg-muted text-[#334155]",
        title: `Quyền xem của ${name} đã hết hạn`,
        detail: cats,
      });
    }
    if (c.status === "FAILED") {
      out.push({
        key: `f-${c.id}`,
        at: c.createdAt,
        icon: UserRoundX,
        tone: "bg-warning-soft text-warning",
        title: `Chưa ghi nhận được quyền xem của ${name}`,
        detail: "Hãy chia sẻ lại. Bác sĩ chưa xem được hồ sơ nào.",
      });
    }
  }
  for (const a of alerts) {
    out.push({
      key: `em-${a.id}`,
      at: a.openedAt,
      icon: Siren,
      tone: "bg-destructive-soft text-[#B91C1C]",
      title: "Thông tin cấp cứu của bạn đã được mở",
      detail: (
        <>
          {doctorName(a.requesterName)} mở ({a.facilityName}). Lý do: {quoteReason(a.reason)}.{" "}
          {a.reviewStatus === "REJECTED" ? (
            <span className="text-[#B91C1C]">Bác sĩ trực lãnh đạo không xác nhận nên quyền xem đã đóng sớm. </span>
          ) : null}
          {a.audited ? (
            <span className="inline-flex items-center gap-1 text-success">
              <ShieldCheck className="size-3.5" aria-hidden /> Bệnh viện đã kiểm tra lại lần mở này.
            </span>
          ) : (
            "Bệnh viện sẽ kiểm tra lại lần mở này."
          )}
        </>
      ),
    });
  }
  for (const l of logs) {
    if (l.accessType !== "SHREDDED") continue;
    out.push({
      key: `s-${l.id}`,
      at: l.timestamp,
      icon: Trash2,
      tone: "bg-muted text-[#334155]",
      title: `${l.facilityName ?? "Cơ sở y tế"} đã hủy một hồ sơ`,
      detail: l.record?.categoryBitmask ? categoryLabelsOf(l.record.categoryBitmask).join(", ") : "Nội dung đã bị xóa vĩnh viễn.",
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

function EmergencyNow({ alert }: { alert: EmergencyAlert }) {
  return (
    <div role="alert" className="rounded-2xl border border-destructive/50 bg-destructive-soft p-4">
      <p className="flex items-center gap-2 font-semibold text-[#991B1B]">
        <Siren className="size-5" aria-hidden /> Thông tin cấp cứu của bạn đang được mở
      </p>
      <p className="mt-1 text-base leading-relaxed">
        {doctorName(alert.requesterName)} mở tại {alert.facilityName}. Tự đóng lúc{" "}
        {formatDateTime(alert.expiresAt)}.
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Chỉ thông tin cấp cứu được mở, các hồ sơ khác vẫn kín. Bệnh viện sẽ kiểm tra lại lần mở này.</p>
    </div>
  );
}

/** Các quyền xem đang có hiệu lực, kèm nút thu hồi. Máy tính: nằm ở cột phải; điện thoại: đầu tab "Quyền & thay đổi". */
function LiveConsents({ consents, now, emergencyOpen, className }: { consents: ConsentDto[]; now: number; emergencyOpen: boolean; className?: string }) {
  const live = consents.filter(isLive);
  return (
    <div className={className}>
      <h2 className="mt-5 mb-2 text-base font-semibold">Đang chia sẻ với</h2>
      {live.length ? (
        <div className="rounded-2xl border bg-card">
          {live.map((c, i) => {
            const d = Math.max(0, Math.ceil((new Date(c.expiresAt).getTime() - now) / DAY_MS));
            const warn = d <= 3;
            return (
              <div key={c.id} className={cn("flex items-center gap-3 px-3.5 py-3", i > 0 && "border-t border-muted")}>
                <Avatar name={c.doctor.fullName} seed={c.doctor.id} size="lg" className="size-10" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{doctorName(c.doctor.fullName)}</p>
                  <p className={cn("text-caption leading-snug", warn ? "text-warning" : "text-muted-foreground")}>
                    {categoryLabelsOf(c.categoryBitmask).join(", ")} · {d === 0 ? "hết hạn hôm nay" : `còn ${d} ngày`}
                  </p>
                  {c.status === "PENDING" ? <p className="text-caption text-warning">Đang ghi nhận, khoảng 1 phút</p> : null}
                </div>
                <RevokeConsentButton consent={c} />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-input bg-card px-5 py-6 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Lock className="size-6" strokeWidth={1.75} aria-hidden />
          </span>
          <p className="mt-2.5 text-base font-semibold">Chưa chia sẻ với bác sĩ nào</p>
          <p className="mt-1 text-caption leading-normal text-muted-foreground">
            {emergencyOpen
              ? "Ngoài lần mở cấp cứu ở trên, không bác sĩ nào xem được hồ sơ của bạn."
              : "Khi đi khám, quét mã QR của bác sĩ để cho phép xem hồ sơ."}
          </p>
          <Button asChild className="mt-3.5 rounded-xl font-semibold">
            <Link href="/patient/sharing">Chia sẻ với bác sĩ</Link>
          </Button>
        </div>
      )}
    </div>
  );
}

function Grants({ consents, events, now, emergencyOpen }: { consents: ConsentDto[]; events: TimelineEvent[]; now: number; emergencyOpen: boolean }) {
  return (
    <>
      <LiveConsents consents={consents} now={now} emergencyOpen={emergencyOpen} className="lg:hidden" />
      <h2 className="mt-6 mb-2 text-base font-semibold lg:mt-5">Các thay đổi</h2>
      {events.length ? (
        <ol>
          {events.map((e, i) => (
            <li key={e.key} className="flex gap-3 pb-[18px]">
              <div className="flex flex-col items-center">
                <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", e.tone)}>
                  <e.icon className="size-4" strokeWidth={2} aria-hidden />
                </span>
                {i < events.length - 1 ? <span className="mt-1 w-0.5 flex-1 bg-border" /> : null}
              </div>
              <div className="min-w-0 flex-1 pt-1">
                <p className="flex flex-wrap items-center gap-2 text-caption text-[#64748B]">
                  <time dateTime={e.at}>{when(e.at, now)}</time>
                  {e.pending ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-px font-medium text-[#92400E]">
                      <Clock className="size-3" aria-hidden /> Đang ghi nhận
                    </span>
                  ) : null}
                </p>
                <p className="text-sm leading-snug font-semibold">{e.title}</p>
                <p className="text-caption leading-normal text-muted-foreground">{e.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-base text-muted-foreground">Chưa có thay đổi nào.</p>
      )}
    </>
  );
}

function Views({ logs, now, onGoGrants }: { logs: AuditLogItem[]; now: number; onGoGrants: () => void }) {
  const views = logs.filter((l) => l.accessType === "NORMAL" || l.accessType === "EMERGENCY");
  const days = useMemo(() => {
    const m = new Map<string, AuditLogItem[]>();
    for (const v of views) {
      const k = dayHeading(v.timestamp, now);
      m.set(k, [...(m.get(k) ?? []), v]);
    }
    return [...m.entries()];
  }, [views, now]);

  if (!views.length) {
    return (
      <div className="mt-5 rounded-2xl border border-dashed border-input bg-card px-5 py-6 text-center">
        <ShieldCheck className="mx-auto size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <p className="mt-2 text-base font-semibold">Chưa có ai mở hồ sơ của bạn</p>
        <p className="mt-1 text-caption text-muted-foreground">Khi bác sĩ xem hồ sơ bạn chia sẻ, từng lần xem sẽ hiện ở đây.</p>
      </div>
    );
  }
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    <>
      {days.map(([day, items]) => (
        <section key={day}>
          <h2 className="mt-5 mb-2 text-sm font-semibold text-muted-foreground">{day}</h2>
          <div className="rounded-2xl border bg-card">
            {items.map((v, i) => {
              const d = new Date(v.timestamp);
              const who = v.accessorName ? doctorName(v.accessorName) : "Người không rõ";
              const what = v.record?.categoryBitmask ? categoryLabelsOf(v.record.categoryBitmask).join(", ") : "một hồ sơ";
              return (
                <div key={v.id} className={cn("flex gap-3 px-3.5 py-3", i > 0 && "border-t border-muted")}>
                  <Avatar name={v.accessorName ?? "?"} size="lg" className="size-10" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug">
                      <strong>{who}</strong> đã xem hồ sơ <strong>{what}</strong>
                    </p>
                    <p className="text-caption leading-normal text-muted-foreground">
                      {p(d.getHours())}:{p(d.getMinutes())}
                      {v.facilityName ? ` · ${v.facilityName}` : ""}
                    </p>
                    {v.accessType === "EMERGENCY" ? (
                      <span className="mt-1 inline-block rounded-md bg-destructive-soft px-2 py-px text-caption font-semibold text-[#991B1B]">Mở khi cấp cứu</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <div className="mt-5 rounded-2xl border bg-card px-4 py-3.5">
        <p className="text-sm font-semibold">Có lần xem bạn không nhận ra?</p>
        <p className="text-caption leading-normal text-muted-foreground">Thu hồi quyền của bác sĩ đó ngay, rồi báo cho bệnh viện hoặc Sở Y tế để kiểm tra.</p>
        <button type="button" onClick={onGoGrants} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:text-primary-hover">
          Xem quyền đang có hiệu lực
        </button>
      </div>
      <TechnicalDetails
        className="mt-4"
        rows={views.slice(0, 20).map((v) => ({
          label: `${formatDateTime(v.timestamp)} · ${v.accessorName ?? shortHash(v.technical.accessorAddress)}`,
          value: v.technical.txHash ?? "Đang ghi nhận",
          copy: v.technical.txHash,
        }))}
      />
    </>
  );
}

export default function PatientActivityPage() {
  const audit = useSWR("audit:mine", api.getMyAudit, { refreshInterval: 10_000 });
  const consents = useSWR("consents:mine", api.listMyConsents, { refreshInterval: 15_000 });
  const [tab, setTab] = useState<Tab>("grants");
  const [now] = useState(() => Date.now());

  const events = useMemo(
    () => buildEvents(consents.data?.items ?? [], audit.data?.emergencyAlerts ?? [], audit.data?.items ?? []),
    [consents.data, audit.data],
  );
  const openNow = audit.data?.emergencyAlerts.filter((a) => a.accessActive) ?? [];
  const loading = audit.isLoading || consents.isLoading;
  const error = audit.error ?? consents.error;

  return (
    <>
      <header className="pb-1">
        <h1 className="text-title font-bold">Nhật ký</h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">Mọi lần bác sĩ xem và mọi thay đổi quyền đều được ghi lại, không ai sửa hay xóa được.</p>
      </header>

      <div className="lg:mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8">
      <aside className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:space-y-4">
        {openNow.map((a) => (
          <div key={a.id} className="mt-4 lg:mt-0">
            <EmergencyNow alert={a} />
          </div>
        ))}
        <div className="hidden lg:block [&_h2]:mt-0">
          {consents.isLoading ? <ListSkeleton rows={2} /> : <LiveConsents consents={consents.data?.items ?? []} now={now} emergencyOpen={openNow.length > 0} />}
        </div>
      </aside>

      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      <div role="tablist" aria-label="Nội dung nhật ký" className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-border p-1 lg:mt-0">
        {(
          [
            ["views", "Ai đã xem"],
            ["grants", "Quyền & thay đổi"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "min-h-11 rounded-[9px] text-sm transition-colors",
              tab === id ? "bg-card font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,.1)]" : "text-[#334155] hover:bg-card/60",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <ListSkeleton rows={3} className="mt-5" />
      ) : error ? (
        <ErrorState
          className="mt-5"
          error={error}
          onRetry={() => {
            void audit.mutate();
            void consents.mutate();
          }}
        />
      ) : tab === "grants" ? (
        <Grants consents={consents.data?.items ?? []} events={events} now={now} emergencyOpen={openNow.length > 0} />
      ) : (
        <Views logs={audit.data?.items ?? []} now={now} onGoGrants={() => setTab("grants")} />
      )}
      </div>
      </div>
    </>
  );
}
