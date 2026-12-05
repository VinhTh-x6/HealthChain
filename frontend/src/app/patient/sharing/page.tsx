"use client";

import { Suspense, useEffect, useId, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { BadgeCheck, ChevronRight, Info, Loader2, ScanLine, Search, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { CATEGORY_KEYS, Category, type CategoryKey } from "@healthchain/shared/constants";
import { Avatar } from "@/components/Avatar";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { TopBar } from "@/components/layout/TopBar";
import { ErrorState, ListSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ConsentDto, PublicUser } from "@/lib/api/types";
import { signGrant } from "@/lib/chain";
import { rewrapDek } from "@/lib/crypto/records";
import { categoryKeysOf, categoryLabel, doctorName, formatDateTime } from "@/lib/format";
import { extractDoctorId } from "@/lib/navigation";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const QrScanner = dynamic(() => import("@/components/QrScanner"), { ssr: false });

const DAY = 86_400;
/** Giây hiện tại — tách khỏi thân component để luật "thuần khiết khi render" không báo nhầm trong handler. */
const nowSec = () => Math.floor(Date.now() / 1000);
const DURATIONS = [
  { id: "24h", label: "24 giờ", seconds: DAY },
  { id: "7d", label: "7 ngày", seconds: 7 * DAY },
  { id: "30d", label: "30 ngày", seconds: 30 * DAY },
  { id: "90d", label: "90 ngày", seconds: 90 * DAY },
] as const;
type DurationId = (typeof DURATIONS)[number]["id"];

/** Thông tin cấp cứu không chia sẻ thủ công — chỉ mở qua quy trình cấp cứu (mở ngay, trực lãnh đạo xác nhận sau). */
const SHAREABLE: CategoryKey[] = CATEGORY_KEYS.filter((k) => k !== "EMERGENCY_SUMMARY");
const DEFAULT_ON: CategoryKey[] = ["GENERAL_EXAM", "LAB_RESULT", "IMAGING"];

const isLive = (c: ConsentDto) => c.status === "ACTIVE" || c.status === "PENDING";
const canReceive = (d: PublicUser) => d.isActive && !!d.walletAddress && !!d.rsaPublicKey;

function daysLeft(iso: string, now: number): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / (DAY * 1000)));
}

/* ------------------------------- Bước 1 ------------------------------- */

function DoctorRow({ doctor, consent, now, first }: { doctor: PublicUser; consent?: ConsentDto; now: number; first: boolean }) {
  let status: { text: string; warn: boolean } | null = null;
  if (consent) {
    const n = categoryKeysOf(consent.categoryBitmask).length;
    const d = daysLeft(consent.expiresAt, now);
    const what = n === 1 ? categoryLabel(categoryKeysOf(consent.categoryBitmask)[0]!) : `${n} loại hồ sơ`;
    status = { text: `Đang xem được ${what} · ${d === 0 ? "hết hạn hôm nay" : `còn ${d} ngày`}`, warn: d <= 3 };
  }
  return (
    <li className={cn(!first && "border-t border-muted")}>
      <Link href={`/patient/sharing?doctor=${doctor.id}`} className="flex min-h-[72px] items-center gap-3 px-3.5 py-2.5 text-foreground hover:bg-muted/50">
        <Avatar name={doctor.fullName} seed={doctor.id} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-base font-semibold">
            <span className="truncate">{doctorName(doctor.fullName)}</span>
            {canReceive(doctor) ? <BadgeCheck className="size-4 shrink-0 text-primary" aria-label="Đã xác minh" /> : null}
          </span>
          <span className="block truncate text-caption text-muted-foreground">{doctor.facility?.name ?? "—"}</span>
          {status ? <span className={cn("block pt-0.5 text-caption", status.warn ? "text-warning" : "text-muted-foreground")}>{status.text}</span> : null}
        </span>
        <ChevronRight className="size-5 shrink-0 text-[#64748B]" strokeWidth={1.75} aria-hidden />
      </Link>
    </li>
  );
}

function PickDoctor() {
  const router = useRouter();
  const doctors = useSWR("directory:doctors", () => api.listDoctorsDirectory());
  const records = useSWR("records:mine", () => api.listRecords());
  const consents = useSWR("consents:mine", api.listMyConsents);
  const [query, setQuery] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const liveByDoctor = useMemo(() => {
    const m = new Map<string, ConsentDto>();
    for (const c of consents.data?.items ?? []) if (isLive(c)) m.set(c.doctor.id, c);
    return m;
  }, [consents.data]);

  const { known, others } = useMemo(() => {
    const seen = new Set<string>([
      ...(records.data?.items ?? []).map((r) => r.creatorDoctor.id),
      ...(consents.data?.items ?? []).map((c) => c.doctor.id),
    ]);
    const q = query.trim().toLowerCase();
    const list = (doctors.data?.items ?? []).filter(
      (d) => !q || d.fullName.toLowerCase().includes(q) || d.facility?.name.toLowerCase().includes(q),
    );
    return { known: list.filter((d) => seen.has(d.id)), others: list.filter((d) => !seen.has(d.id)) };
  }, [doctors.data, records.data, consents.data, query]);

  return (
    <>
      <TopBar title="Chia sẻ hồ sơ" backHref="/patient" backLabel="Hồ sơ của tôi" right="Bước 1/2" />
      <h1 className="text-title font-bold">Chia sẻ với bác sĩ nào?</h1>
      <p className="mt-1 text-sm leading-normal text-muted-foreground">Danh sách chỉ gồm bác sĩ đang hành nghề tại các bệnh viện trong hệ thống.</p>

      <div className="lg:mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8">
      {/* Cột phải trên máy tính: quét QR + cách chia sẻ hoạt động. Trên điện thoại nút quét nằm trên cùng như cũ. */}
      <aside className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1">
      <button
        type="button"
        onClick={() => {
          setScanError(null);
          setScanOpen(true);
        }}
        className="mt-5 flex w-full items-center gap-3.5 rounded-2xl bg-primary p-4 text-left text-primary-foreground transition-colors hover:bg-primary-hover lg:mt-0"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
          <ScanLine className="size-6" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="flex-1">
          <span className="block text-base font-semibold">Quét mã QR của bác sĩ</span>
          <span className="block text-caption text-[#CCFBF1]">Nhanh nhất khi bạn đang ở phòng khám</span>
        </span>
      </button>
      {scanError ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {scanError}
        </p>
      ) : null}
      <section className="mt-4 hidden rounded-2xl border bg-card p-5 lg:block">
        <h2 className="text-base font-semibold">Chia sẻ hoạt động thế nào?</h2>
        <ol className="mt-3 space-y-3 text-sm leading-relaxed text-[#334155]">
          {[
            "Bạn chọn bác sĩ, loại hồ sơ được xem và thời hạn.",
            "Bác sĩ chỉ mở được đúng các loại đó, tự hết quyền khi hết hạn.",
            "Mỗi lần bác sĩ xem đều được ghi vào Nhật ký của bạn.",
            "Bạn thu hồi bất cứ lúc nào, có hiệu lực ngay.",
          ].map((t, i) => (
            <li key={t} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-caption font-bold text-primary">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
      </section>
      </aside>

      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      <label className="mt-3 flex min-h-12 items-center lg:mt-0 gap-2.5 rounded-xl border border-input bg-card px-3.5 text-[#64748B] focus-within:border-primary">
        <Search className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm theo tên bác sĩ hoặc bệnh viện"
          aria-label="Tìm bác sĩ"
          className="min-w-0 flex-1 self-stretch bg-transparent text-base text-foreground outline-none placeholder:text-[#64748B]"
        />
      </label>

      {doctors.isLoading ? (
        <ListSkeleton rows={3} className="mt-6" />
      ) : doctors.error ? (
        <ErrorState className="mt-6" error={doctors.error} onRetry={() => doctors.mutate()} />
      ) : known.length + others.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed bg-card p-6 text-center text-muted-foreground">Không tìm thấy bác sĩ phù hợp.</p>
      ) : (
        <>
          {known.length ? (
            <>
              <h2 className="mt-6 mb-2 text-base font-semibold">Bác sĩ bạn từng khám</h2>
              <ul className="rounded-2xl border bg-card">
                {known.map((d, i) => (
                  <DoctorRow key={d.id} doctor={d} consent={liveByDoctor.get(d.id)} now={now} first={i === 0} />
                ))}
              </ul>
            </>
          ) : null}
          {others.length ? (
            <>
              <h2 className="mt-6 mb-2 text-base font-semibold">{known.length ? "Bác sĩ khác" : "Bác sĩ"}</h2>
              <ul className="rounded-2xl border bg-card">
                {others.map((d, i) => (
                  <DoctorRow key={d.id} doctor={d} consent={liveByDoctor.get(d.id)} now={now} first={i === 0} />
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
      </div>
      </div>

      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quét mã QR của bác sĩ</DialogTitle>
            <DialogDescription>Hướng camera vào mã QR bác sĩ đưa cho bạn.</DialogDescription>
          </DialogHeader>
          {scanOpen ? (
            <QrScanner
              onResult={(text) => {
                setScanOpen(false);
                const id = extractDoctorId(text);
                if (!id) {
                  setScanError("Đây không phải mã QR của bác sĩ. Hãy thử lại hoặc tìm theo tên.");
                  return;
                }
                router.push(`/patient/sharing?doctor=${id}`);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ------------------------------- Bước 2 ------------------------------- */

function ConfigureShare({ doctorId }: { doctorId: string }) {
  const router = useRouter();
  const pwId = useId();
  const { user, keys } = useUnlocked();
  const { mutate } = useSWRConfig();
  const doctors = useSWR("directory:doctors", () => api.listDoctorsDirectory());
  const records = useSWR("records:mine", () => api.listRecords());
  const [off, setOff] = useState<Set<CategoryKey> | null>(null);
  const [duration, setDuration] = useState<DurationId>("7d");
  const [pinOpen, setPinOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(t);
  }, []);

  const doctor = doctors.data?.items.find((d) => d.id === doctorId) ?? null;
  const shareable = useMemo(() => (records.data?.items ?? []).filter((r) => r.anchorStatus !== "SHREDDED" && r.wrappedDek && !r.nextRecordId), [records.data]);
  const counts = useMemo(() => {
    const c: Partial<Record<CategoryKey, number>> = {};
    for (const r of shareable) for (const k of r.categories) c[k] = (c[k] ?? 0) + 1;
    return c;
  }, [shareable]);
  // Mặc định bật Khám tổng quát, Xét nghiệm, Hình ảnh — bệnh nhân tự bật thêm Đơn thuốc / Tiêm chủng nếu muốn.
  const offSet = off ?? new Set(SHAREABLE.filter((k) => !DEFAULT_ON.includes(k)));
  const active = SHAREABLE.filter((k) => !offSet.has(k));
  const mask = active.reduce((m, k) => m | Category[k], 0);
  // Gửi cả các bản cũ đã đính chính trong phạm vi để bác sĩ đọc được chuỗi phiên bản.
  const inScope = (records.data?.items ?? []).filter((r) => r.anchorStatus !== "SHREDDED" && r.wrappedDek && (r.categoryBitmask & ~mask) === 0);
  const total = active.reduce((s, k) => s + (counts[k] ?? 0), 0);
  const dur = DURATIONS.find((d) => d.id === duration)!;
  const expiresAt = now + dur.seconds;
  const until = formatDateTime(expiresAt * 1000).replace(/^(.+), (\d\d:\d\d)$/, "$2 ngày $1");
  const none = mask === 0;
  const name = doctor ? doctorName(doctor.fullName) : "";

  const submit = async () => {
    if (!doctor || none) return;
    setSending(true);
    setPwError(null);
    try {
      // Xác nhận lại mật khẩu đăng nhập (máy chủ kiểm tra) — chắc chắn chính chủ đang cho phép.
      try {
        await api.login(user.email, password);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 400)) {
          setPwError("Mật khẩu chưa đúng. Hãy thử lại.");
          return;
        }
        throw e;
      }
      if (!canReceive(doctor)) throw new Error("Bác sĩ chưa kích hoạt tài khoản, chưa thể chia sẻ.");
      if (!user.patientDidHash) throw new Error("Tài khoản chưa có định danh bệnh nhân.");
      const exp = nowSec() + dur.seconds;
      // Bọc lại khóa của từng hồ sơ trong phạm vi bằng khóa công khai của bác sĩ — ngay trên điện thoại.
      const wrappedKeys = await Promise.all(
        inScope.map(async (r) => ({ recordId: r.id, wrappedDek: await rewrapDek(keys.rsaPrivateKey, r.wrappedDek!, doctor.rsaPublicKey!) })),
      );
      const sig = await signGrant(keys.wallet, {
        patientDidHash: user.patientDidHash,
        doctorWallet: doctor.walletAddress!,
        categoryBitmask: mask,
        expiresAt: exp,
      });
      const res = await api.grantConsent({ doctorId: doctor.id, categoryBitmask: mask, expiresAt: exp, wrappedKeys, ...sig });
      setPinOpen(false);
      setPassword("");
      toast.success(`Đã chia sẻ với ${name}`, {
        description: `Bác sĩ xem được ${res.sharedRecords} hồ sơ đến ${formatDateTime(exp * 1000)}.`,
        action: { label: "Xem trong Nhật ký", onClick: () => router.push("/patient/activity") },
      });
      await Promise.all([mutate("consents:mine"), mutate("audit:mine")]);
      router.replace("/patient/sharing");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  if (doctors.isLoading || records.isLoading) {
    return (
      <>
        <TopBar title="Chia sẻ hồ sơ" backHref="/patient/sharing" backLabel="Chọn bác sĩ khác" right="Bước 2/2" />
        <ListSkeleton rows={4} />
      </>
    );
  }
  if (doctors.error || records.error) {
    return (
      <>
        <TopBar title="Chia sẻ hồ sơ" backHref="/patient/sharing" backLabel="Chọn bác sĩ khác" right="Bước 2/2" />
        <ErrorState error={doctors.error ?? records.error} onRetry={() => void Promise.all([doctors.mutate(), records.mutate()])} />
      </>
    );
  }
  if (!doctor) {
    return (
      <>
        <TopBar title="Chia sẻ hồ sơ" backHref="/patient/sharing" backLabel="Chọn bác sĩ khác" right="Bước 2/2" />
        <div className="rounded-2xl border bg-card p-6 text-center">
          <p className="font-semibold">Không tìm thấy bác sĩ này</p>
          <p className="mt-1 text-base text-muted-foreground">Mã QR có thể đã cũ, hoặc bác sĩ đã nghỉ làm tại bệnh viện, hoặc đã bị thu hồi giấy phép hành nghề.</p>
          <Button asChild className="mt-4">
            <Link href="/patient/sharing">Chọn bác sĩ khác</Link>
          </Button>
        </div>
      </>
    );
  }

  return (
    <div className="pb-32 md:pb-0">
      <TopBar title="Chia sẻ hồ sơ" backHref="/patient/sharing" backLabel="Chọn bác sĩ khác" right="Bước 2/2" />

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8">
      <div className="min-w-0">
      <section className="flex items-center gap-3 rounded-2xl border bg-card p-3.5">
        <Avatar name={doctor.fullName} seed={doctor.id} size="xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold">{name}</h1>
          <p className="truncate text-caption text-muted-foreground">{doctor.facility?.name ?? "—"}</p>
          {canReceive(doctor) ? (
            <p className="flex items-center gap-1 pt-0.5 text-caption text-success">
              <BadgeCheck className="size-3.5" aria-hidden /> Đang hành nghề tại bệnh viện này
            </p>
          ) : (
            <p className="flex items-center gap-1 pt-0.5 text-caption text-warning">
              <TriangleAlert className="size-3.5" aria-hidden /> Bác sĩ chưa kích hoạt tài khoản, chưa chia sẻ được
            </p>
          )}
        </div>
        <Link href="/patient/sharing" className="flex min-h-11 min-w-11 items-center justify-center px-1 text-sm font-medium text-primary">
          Đổi
        </Link>
      </section>

      <h2 className="mt-6 text-lg font-semibold">Bác sĩ được xem những gì?</h2>
      <p className="mb-3 text-sm leading-normal text-muted-foreground">Chỉ những loại bạn bật. Hồ sơ mới cùng loại cũng xem được trong thời hạn.</p>
      <div className="rounded-2xl border bg-card">
        {SHAREABLE.map((k, i) => {
          const on = !offSet.has(k);
          const Icon = CATEGORY_ICONS[k];
          return (
            <button
              key={k}
              id={`cat-${k}`}
              type="button"
              role="switch"
              aria-checked={on}
              onClick={() => {
                const next = new Set(offSet);
                if (on) next.add(k);
                else next.delete(k);
                setOff(next);
              }}
              className={cn("flex min-h-16 w-full items-center gap-3 px-3.5 text-left", i > 0 && "border-t border-muted")}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[#334155]">
                <Icon className="size-5" strokeWidth={1.75} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium">{categoryLabel(k)}</span>
                <span className="block text-caption text-[#64748B]">{counts[k] ?? 0} hồ sơ</span>
              </span>
              <span className={cn("relative h-7 w-[46px] shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-input")} aria-hidden>
                <span className={cn("absolute top-[3px] size-[22px] rounded-full bg-white shadow transition-[left]", on ? "left-[21px]" : "left-[3px]")} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2.5 flex gap-2 text-caption leading-normal text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        Thông tin cấp cứu không chia sẻ ở đây. Thông tin này chỉ mở khi cấp cứu, bạn được báo ngay và bệnh viện kiểm tra lại từng lần mở.
      </p>

      <h2 className="mt-6 mb-2.5 text-lg font-semibold">Trong bao lâu?</h2>
      <div role="radiogroup" aria-label="Thời hạn" className="grid grid-cols-4 gap-2">
        {DURATIONS.map((d) => {
          const on = d.id === duration;
          return (
            <button
              key={d.id}
              id={`dur-${d.id}`}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setDuration(d.id)}
              className={cn(
                "min-h-12 rounded-xl border-[1.5px] text-sm font-semibold transition-colors",
                on ? "border-primary bg-accent text-accent-foreground" : "border-border bg-card text-[#334155] hover:bg-muted",
              )}
            >
              {d.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-caption text-muted-foreground">Tự hết hạn lúc {until}</p>
      </div>

      {/* Cột phải trên máy tính: tóm tắt + nút xác nhận luôn trong tầm mắt. */}
      <aside className="lg:sticky lg:top-24">
      <h2 className="mb-2.5 hidden text-lg font-semibold lg:block">Tóm tắt</h2>
      <section className="mt-5 lg:mt-0 rounded-2xl border border-[#99F6E4] bg-accent p-4 text-base leading-relaxed text-[#134E4A]" aria-live="polite">
        {none ? (
          "Hãy bật ít nhất một loại hồ sơ để chia sẻ."
        ) : (
          <>
            <strong>{name}</strong> sẽ xem được <strong>{total} hồ sơ</strong> thuộc {active.length} loại, trong <strong>{dur.label}</strong>. Bạn có thể thu
            hồi bất cứ lúc nào.
          </>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-[63px] z-30 flex flex-col gap-1.5 border-t bg-card px-5 pt-3 pb-3 md:static md:mt-6 md:border-0 md:bg-transparent md:p-0 lg:mt-4">
        <Button size="lg" className="w-full rounded-xl font-semibold md:w-auto lg:w-full" disabled={none || !canReceive(doctor)} onClick={() => setPinOpen(true)}>
          Xác nhận chia sẻ
        </Button>
        <span className="text-center text-caption text-[#64748B] md:text-left lg:text-center">Bạn sẽ nhập mật khẩu để xác nhận</span>
      </div>
      </aside>
      </div>

      <Dialog
        open={pinOpen}
        onOpenChange={(o) => {
          if (sending) return;
          setPinOpen(o);
          if (!o) {
            setPassword("");
            setPwError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nhập mật khẩu</DialogTitle>
            <DialogDescription>
              Để chắc chắn chính bạn đang cho phép <strong className="text-foreground">{name}</strong> xem {total} hồ sơ trong {dur.label}.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className="space-y-1"
          >
            <Label htmlFor={pwId}>Mật khẩu đăng nhập</Label>
            <Input
              id={pwId}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!pwError}
              aria-describedby={pwError ? `${pwId}-err` : undefined}
              autoFocus
            />
            {pwError ? (
              <p id={`${pwId}-err`} role="alert" className="pt-1 text-sm text-destructive">
                {pwError}
              </p>
            ) : null}
            <Link href="/recovery" className="inline-flex min-h-11 items-center text-sm font-medium text-primary">
              Quên mật khẩu?
            </Link>
            <Button type="submit" size="lg" className="w-full rounded-xl font-semibold" disabled={sending || !password} aria-busy={sending}>
              {sending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {sending ? "Đang xác nhận…" : "Xác nhận chia sẻ"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SharingInner() {
  const params = useSearchParams();
  const doctor = params.get("doctor");
  return doctor ? <ConfigureShare key={doctor} doctorId={doctor} /> : <PickDoctor />;
}

export default function PatientSharingPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <SharingInner />
    </Suspense>
  );
}
