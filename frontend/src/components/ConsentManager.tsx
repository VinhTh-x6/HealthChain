"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Ban, CalendarClock, Check, Loader2, Search, Share2, Stethoscope, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";
import { type CategoryKey } from "@healthchain/shared/constants";
import { CategoryPicker } from "@/components/CategoryPicker";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CategoryBadges, ConsentStatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ConsentDto, PublicUser } from "@/lib/api/types";
import { signGrant, signRevoke } from "@/lib/chain";
import { rewrapDek } from "@/lib/crypto/records";
import { categoryLabelsOf, formatDateTime, formatRelative, initials } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const DURATIONS = [
  { id: "1h", label: "1 giờ", seconds: 3600 },
  { id: "24h", label: "24 giờ", seconds: 86_400 },
  { id: "7d", label: "7 ngày", seconds: 7 * 86_400 },
  { id: "30d", label: "30 ngày", seconds: 30 * 86_400 },
  { id: "custom", label: "Tùy chọn", seconds: 0 },
] as const;
type DurationId = (typeof DURATIONS)[number]["id"];

function toLocalInput(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

function computeExpiresAt(duration: DurationId, custom: string, nowSec: number): number {
  const d = DURATIONS.find((x) => x.id === duration)!;
  return duration === "custom" ? Math.floor(new Date(custom).getTime() / 1000) : nowSec + d.seconds;
}

function expiryErrorOf(expiresAt: number, nowSec: number): string | null {
  if (!Number.isFinite(expiresAt) || expiresAt <= nowSec + 120) return "Thời hạn phải sau thời điểm hiện tại ít nhất vài phút.";
  if (expiresAt > nowSec + 365 * 86_400) return "Thời hạn tối đa 1 năm.";
  return null;
}

/** Đồng hồ thô (giây) cập nhật mỗi 30 giây — để kiểm tra thời hạn khi render mà không gọi Date.now() trong render. */
function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function GrantForm({ onDone }: { onDone: () => void }) {
  const { user, keys } = useUnlocked();
  const doctors = useSWR("directory:doctors", () => api.listDoctorsDirectory());
  const records = useSWR("records:mine", () => api.listRecords());
  const [query, setQuery] = useState("");
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [mask, setMask] = useState(0);
  const [duration, setDuration] = useState<DurationId>("24h");
  const [custom, setCustom] = useState(() => toLocalInput(new Date(Date.now() + 3 * 86_400_000)));
  const [confirmOpen, setConfirmOpen] = useState(false);

  const doctor = doctors.data?.items.find((d) => d.id === doctorId) ?? null;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (doctors.data?.items ?? []).filter((d) => !q || d.fullName.toLowerCase().includes(q) || d.facility?.name.toLowerCase().includes(q));
  }, [doctors.data, query]);

  const shareable = useMemo(() => (records.data?.items ?? []).filter((r) => r.anchorStatus !== "SHREDDED" && r.wrappedDek), [records.data]);
  const counts = useMemo(() => {
    const c: Partial<Record<CategoryKey, number>> = {};
    for (const r of shareable) for (const k of r.categories) c[k] = (c[k] ?? 0) + 1;
    return c;
  }, [shareable]);
  const inScope = shareable.filter((r) => (r.categoryBitmask & ~mask) === 0);

  const now = useNowSeconds();
  const expiresAt = computeExpiresAt(duration, custom, now);
  const expiryError = expiryErrorOf(expiresAt, now);
  const canSubmit = !!doctor && mask > 0 && !expiryError;

  const grant = async () => {
    try {
      if (!doctor?.walletAddress || !doctor.rsaPublicKey) throw new Error("Bác sĩ chưa kích hoạt khóa bảo mật, chưa thể chia sẻ.");
      if (!user.patientDidHash) throw new Error("Tài khoản chưa có định danh bệnh nhân.");
      // Tính lại thời hạn tại thời điểm ký (không dùng giá trị xem trước có thể đã cũ).
      const nowSec = Math.floor(Date.now() / 1000);
      const expiresAt = computeExpiresAt(duration, custom, nowSec);
      const err = expiryErrorOf(expiresAt, nowSec);
      if (err) throw new Error(err);
      // Bọc lại DEK của từng hồ sơ trong phạm vi bằng khóa công khai của bác sĩ — ngay trên thiết bị.
      const wrappedKeys = await Promise.all(
        inScope.map(async (r) => ({ recordId: r.id, wrappedDek: await rewrapDek(keys.rsaPrivateKey, r.wrappedDek!, doctor.rsaPublicKey!) })),
      );
      const sig = await signGrant(keys.wallet, {
        patientDidHash: user.patientDidHash,
        doctorWallet: doctor.walletAddress,
        categoryBitmask: mask,
        expiresAt,
      });
      const res = await api.grantConsent({ doctorId: doctor.id, categoryBitmask: mask, expiresAt, wrappedKeys, ...sig });
      toast.success(`Đã chia sẻ ${res.sharedRecords} hồ sơ với ${doctor.fullName}.`);
      setDoctorId(null);
      setMask(0);
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
      throw e;
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground">1</span> Chọn bác sĩ
        </h3>
        <div className="relative">
          <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Label htmlFor="doctor-q" className="sr-only">
            Tìm bác sĩ
          </Label>
          <Input id="doctor-q" placeholder="Tìm theo tên bác sĩ hoặc bệnh viện" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        {doctors.isLoading ? (
          <ListSkeleton rows={2} />
        ) : doctors.error ? (
          <ErrorState error={doctors.error} onRetry={() => doctors.mutate()} />
        ) : (
          <RadioGroup value={doctorId ?? ""} onValueChange={setDoctorId} className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {filtered.map((d: PublicUser) => (
              <label
                key={d.id}
                htmlFor={`doc-${d.id}`}
                className={cn(
                  "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card p-3 transition-colors",
                  doctorId === d.id ? "border-primary bg-accent" : "hover:bg-muted",
                )}
              >
                <RadioGroupItem id={`doc-${d.id}`} value={d.id} />
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary-hover">{initials(d.fullName)}</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{d.fullName}</span>
                  <span className="block truncate text-sm text-muted-foreground">{d.facility?.name ?? "—"}</span>
                </span>
              </label>
            ))}
            {filtered.length === 0 ? <p className="text-muted-foreground">Không tìm thấy bác sĩ phù hợp.</p> : null}
          </RadioGroup>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground">2</span> Chọn loại hồ sơ được xem
        </h3>
        <CategoryPicker value={mask} onChange={setMask} counts={counts} />
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground">3</span> Thời hạn chia sẻ
        </h3>
        <RadioGroup value={duration} onValueChange={(v) => setDuration(v as DurationId)} className="flex flex-wrap gap-2">
          {DURATIONS.map((d) => (
            <label
              key={d.id}
              htmlFor={`dur-${d.id}`}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-full border bg-card px-4 transition-colors",
                duration === d.id ? "border-primary bg-accent" : "hover:bg-muted",
              )}
            >
              <RadioGroupItem id={`dur-${d.id}`} value={d.id} />
              {d.label}
            </label>
          ))}
        </RadioGroup>
        {duration === "custom" ? (
          <div className="max-w-xs space-y-2">
            <Label htmlFor="custom-exp">Hết hạn lúc</Label>
            <Input id="custom-exp" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} />
          </div>
        ) : null}
        <p className={cn("flex items-center gap-2 text-[15px]", expiryError ? "text-destructive" : "text-muted-foreground")}>
          <CalendarClock className="size-4" aria-hidden />
          {expiryError ?? `Tự động hết hạn lúc ${formatDateTime(expiresAt * 1000)}`}
        </p>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        trigger={
          <Button size="lg" className="w-full sm:w-auto" disabled={!canSubmit}>
            <Share2 aria-hidden /> Chia sẻ {inScope.length} hồ sơ
          </Button>
        }
        title="Xác nhận chia sẻ hồ sơ"
        description={
          <div className="space-y-2 text-foreground">
            <p>
              <span className="text-muted-foreground">Bác sĩ:</span> <strong>{doctor?.fullName}</strong> — {doctor?.facility?.name}
            </p>
            <p>
              <span className="text-muted-foreground">Được xem:</span> {categoryLabelsOf(mask).join(", ")} ({inScope.length} hồ sơ hiện có)
            </p>
            <p>
              <span className="text-muted-foreground">Đến:</span> {formatDateTime(expiresAt * 1000)}
            </p>
            <p className="text-sm text-muted-foreground">Bạn có thể thu hồi bất cứ lúc nào. Bác sĩ sẽ mất quyền xem ngay lập tức.</p>
          </div>
        }
        confirmLabel="Đồng ý chia sẻ"
        onConfirm={grant}
      />
    </div>
  );
}

function ConsentCard({ consent, onChanged }: { consent: ConsentDto; onChanged: () => void }) {
  const { user, keys } = useUnlocked();
  const revocable = consent.status === "ACTIVE" || consent.status === "PENDING";
  const revoke = async () => {
    try {
      if (!consent.doctor.walletAddress || !user.patientDidHash) throw new Error("Thiếu thông tin để thu hồi.");
      const sig = await signRevoke(keys.wallet, { patientDidHash: user.patientDidHash, doctorWallet: consent.doctor.walletAddress });
      await api.revokeConsent({ consentId: consent.id, ...sig });
      toast.success(`Đã thu hồi quyền của ${consent.doctor.fullName}. Bác sĩ không còn xem được hồ sơ.`);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
      throw e;
    }
  };

  return (
    <Card className={cn("py-4", !revocable && "opacity-80")}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-hover">
              <Stethoscope className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold">{consent.doctor.fullName}</p>
              <p className="truncate text-sm text-muted-foreground">{consent.doctor.facility?.name ?? "—"}</p>
            </div>
          </div>
          <ConsentStatusBadge status={consent.status} />
        </div>
        <CategoryBadges mask={consent.categoryBitmask} />
        <p className="text-[15px] text-muted-foreground">
          {consent.status === "REVOKED"
            ? `Đã thu hồi ${formatRelative(consent.revokedAt ?? consent.createdAt)}`
            : consent.status === "EXPIRED"
              ? `Đã hết hạn lúc ${formatDateTime(consent.expiresAt)}`
              : `Hết hạn ${formatRelative(consent.expiresAt)} (${formatDateTime(consent.expiresAt)}) · ${consent.sharedRecords} hồ sơ`}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TechnicalDetails
            className="flex-1"
            rows={[
              { label: "Trạng thái trên chuỗi", value: consent.technical.onChainStatus },
              { label: "Giao dịch cấp quyền", value: consent.technical.grantTxHash ?? "—", copy: consent.technical.grantTxHash },
              { label: "Giao dịch thu hồi", value: consent.technical.revokeTxHash ?? "—", copy: consent.technical.revokeTxHash },
              { label: "Ví bác sĩ", value: consent.doctor.walletAddress ?? "—", copy: consent.doctor.walletAddress },
            ]}
          />
        </div>
        {revocable ? (
          <ConfirmDialog
            trigger={
              <Button variant="outline" className="w-full border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive sm:w-auto">
                <Ban aria-hidden /> Thu hồi quyền ngay
              </Button>
            }
            destructive
            title={`Thu hồi quyền của ${consent.doctor.fullName}?`}
            description="Bác sĩ sẽ không xem được hồ sơ của bạn ngay lập tức, kể cả các hồ sơ đã chia sẻ trước đó."
            confirmLabel="Thu hồi"
            onConfirm={revoke}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Quản lý chia sẻ: cấp quyền theo danh mục + thời hạn, thu hồi tức thì (ký trên thiết bị, không cần ví ngoài). */
export function ConsentManager() {
  const consents = useSWR("consents:mine", api.listMyConsents, { refreshInterval: 15_000 });
  const [formOpen, setFormOpen] = useState(false);
  const active = consents.data?.items.filter((c) => c.status === "ACTIVE" || c.status === "PENDING") ?? [];
  const past = consents.data?.items.filter((c) => c.status !== "ACTIVE" && c.status !== "PENDING") ?? [];

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRoundCheck className="size-5 text-primary" aria-hidden /> Chia sẻ hồ sơ với bác sĩ
          </CardTitle>
          <CardDescription>Bác sĩ chỉ thấy đúng loại hồ sơ bạn chọn, và tự mất quyền khi hết hạn.</CardDescription>
        </CardHeader>
        <CardContent>
          {formOpen ? (
            <GrantForm
              onDone={() => {
                setFormOpen(false);
                void consents.mutate();
              }}
            />
          ) : (
            <Button size="lg" className="w-full sm:w-auto" onClick={() => setFormOpen(true)}>
              <Share2 aria-hidden /> Tạo chia sẻ mới
            </Button>
          )}
        </CardContent>
      </Card>

      <section className="space-y-3" aria-labelledby="active-consents">
        <h2 id="active-consents" className="flex items-center gap-2 text-lg font-semibold">
          <Check className="size-5 text-success" aria-hidden /> Đang chia sẻ
          {consents.isValidating ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Đang cập nhật" /> : null}
        </h2>
        {consents.isLoading ? (
          <ListSkeleton rows={2} />
        ) : consents.error ? (
          <ErrorState error={consents.error} onRetry={() => consents.mutate()} />
        ) : active.length === 0 ? (
          <EmptyState icon={Share2} title="Bạn chưa chia sẻ hồ sơ với ai" description="Hồ sơ của bạn đang hoàn toàn riêng tư." />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {active.map((c) => (
              <ConsentCard key={c.id} consent={c} onChanged={() => void consents.mutate()} />
            ))}
          </div>
        )}
      </section>

      {past.length > 0 ? (
        <section className="space-y-3" aria-labelledby="past-consents">
          <h2 id="past-consents" className="text-lg font-semibold text-muted-foreground">
            Đã kết thúc
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {past.map((c) => (
              <ConsentCard key={c.id} consent={c} onChanged={() => void consents.mutate()} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
