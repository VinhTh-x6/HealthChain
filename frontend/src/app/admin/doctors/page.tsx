"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, ArrowRightLeft, Clock, KeyRound, LogOut, Plus, Search, ShieldOff, Stethoscope, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { EMAIL_RE, FormSheet, TextField } from "@/components/admin/FormSheet";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ResponsiveTable, type Column } from "@/components/ResponsiveTable";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ManagedDoctor, TransferDoctor } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { wipe } from "@/lib/crypto/encoding";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { facilityCodeToBytes32 } from "@/lib/crypto/rawTx";
import { facilityPrivateKeyForManager, grantForDoctor } from "@/lib/facilityCustody";
import { sealFacilityKey } from "@/lib/crypto/facilityKey";
import { doctorName, initials } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

interface DoctorForm {
  fullName: string;
  email: string;
  password: string;
}
const EMPTY: DoctorForm = { fullName: "", email: "", password: "" };

/**
 * Quản lý bệnh viện tiếp nhận bác sĩ MỚI vào cơ sở của mình. Sở Y tế không thêm bác sĩ: quan hệ làm việc là của
 * bệnh viện, Sở quản lý giấy phép hành nghề.
 */
function CreateDoctor({ onCreated }: { onCreated: () => void }) {
  const { user, keys } = useUnlocked();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<DoctorForm>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const validate = (f: DoctorForm) => {
    const e: Partial<Record<keyof DoctorForm, string>> = {};
    if (f.fullName.trim().length < 2) e.fullName = "Nhập họ tên bác sĩ.";
    if (!EMAIL_RE.test(f.email.trim())) e.email = "Email không hợp lệ.";
    if (f.password.length < 8) e.password = "Mật khẩu tối thiểu 8 ký tự.";
    return e;
  };
  const errors = touched ? validate(form) : {};
  const set = (k: keyof DoctorForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setTouched(true);
    if (Object.keys(validate(form)).length) return;
    const facilityCode = user.facility?.code;
    if (!facilityCode) {
      toast.error("Không xác định được cơ sở y tế.");
      return;
    }
    setBusy(true);
    let master: Uint8Array | null = null;
    try {
      const acc = await generateAccountKeys(form.password);
      master = acc.masterKey;
      // Giao khóa lưu trữ hồ sơ của bệnh viện cho bác sĩ mới (lần đầu: tạo khóa cho bệnh viện ngay trên máy này).
      const facilityKeyGrant = await grantForDoctor(user, keys, acc.rsaPublicKey);
      const signedTx = await prepareAndSign(keys.wallet, "registerDoctor", [facilityCodeToBytes32(facilityCode), acc.walletAddress]);
      await api.createDoctor({
        email: form.email.trim(),
        fullName: form.fullName.trim(),
        password: form.password,
        walletAddress: acc.walletAddress,
        rsaPublicKey: acc.rsaPublicKey,
        encryptedKeyBundle: acc.encryptedKeyBundle,
        facilityKeyGrant,
        signedTx,
      });
      toast.success(`Đã thêm ${doctorName(form.fullName)}`, { description: "Tài khoản dùng được sau khi ghi nhận xong, thường trong khoảng 1 phút." });
      setForm(EMPTY);
      setTouched(false);
      setOpen(false);
      onCreated();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      wipe(master);
      setBusy(false);
    }
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Thêm bác sĩ
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Thêm bác sĩ"
        description={`Tạo tài khoản cho bác sĩ mới làm việc tại ${user.facility?.name ?? "cơ sở"}. Khóa bảo mật của bác sĩ được tạo ngay trên máy này và bảo vệ bằng mật khẩu khởi tạo.`}
        submitLabel="Ký số & thêm bác sĩ"
        busy={busy}
        onSubmit={() => void submit()}
      >
        <TextField id="d-name" label="Họ tên" value={form.fullName} onChange={set("fullName")} required error={errors.fullName} placeholder="Nguyễn Văn A" />
        <TextField id="d-email" label="Email đăng nhập" type="email" value={form.email} onChange={set("email")} required error={errors.email} autoComplete="off" />
        <TextField
          id="d-pw"
          label="Mật khẩu khởi tạo"
          type="password"
          value={form.password}
          onChange={set("password")}
          required
          error={errors.password}
          autoComplete="new-password"
          hint="Bác sĩ dùng mật khẩu này để đăng nhập & mở khóa bảo mật."
        />
        <p className="rounded-lg bg-accent p-3 text-base">
          Bác sĩ chuyển từ cơ sở khác đến (đã có tài khoản)? Dùng <strong>Tiếp nhận bác sĩ chuyển đến</strong> để giữ nguyên tài khoản và khóa của bác sĩ.
        </p>
      </FormSheet>
    </>
  );
}

/**
 * Tiếp nhận bác sĩ chuyển công tác đến: bác sĩ đã được cơ sở cũ kết thúc làm việc và còn giấy phép hành nghề.
 * Giữ nguyên tài khoản & khóa; quyền xem hồ sơ cũ KHÔNG đi theo (bệnh nhân phải chia sẻ lại).
 */
function TransferInDoctor({ onDone }: { onDone: () => void }) {
  const { user, keys } = useUnlocked();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [found, setFound] = useState<TransferDoctor | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setEmail("");
    setError(undefined);
    setFound(null);
  };

  const lookup = async () => {
    if (!EMAIL_RE.test(email.trim())) {
      setError("Email không hợp lệ.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.lookupTransferDoctor(email.trim());
      setFound(res.doctor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const rehire = async () => {
    if (!found || !user.facility) return;
    if (!found.rsaPublicKey) {
      toast.error("Tài khoản bác sĩ chưa có khóa bảo mật, chưa thể tiếp nhận.");
      return;
    }
    setBusy(true);
    try {
      const facilityKeyGrant = await grantForDoctor(user, keys, found.rsaPublicKey);
      const signedTx = await prepareAndSign(keys.wallet, "registerDoctor", [facilityCodeToBytes32(user.facility.code), found.walletAddress]);
      await api.rehireDoctor(found.id, signedTx, facilityKeyGrant);
      toast.success(`Đã tiếp nhận ${doctorName(found.fullName)}`, { description: `Bác sĩ đăng nhập lại để làm việc tại ${user.facility.name}.` });
      reset();
      setOpen(false);
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <ArrowRightLeft aria-hidden /> Tiếp nhận bác sĩ chuyển đến
      </Button>
      <FormSheet
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset();
        }}
        title="Tiếp nhận bác sĩ chuyển đến"
        description="Dành cho bác sĩ đã được cơ sở cũ kết thúc làm việc và còn giấy phép hành nghề. Tài khoản và khóa của bác sĩ được giữ nguyên."
        submitLabel={found ? "Ký số & tiếp nhận" : "Tra cứu"}
        busy={busy}
        onSubmit={() => void (found ? rehire() : lookup())}
      >
        <TextField
          id="t-email"
          label="Email đăng nhập của bác sĩ"
          type="email"
          value={email}
          onChange={(v) => {
            setEmail(v);
            setFound(null);
            setError(undefined);
          }}
          required
          error={error}
          autoComplete="off"
        />
        {found ? (
          <div className="space-y-2 rounded-xl border bg-card p-4">
            <p className="font-semibold">{doctorName(found.fullName)}</p>
            <p className="text-sm text-muted-foreground">{found.email}</p>
            <p className="text-sm text-[#334155]">
              Cơ sở trước: <strong className="font-medium">{found.previousFacility?.name ?? "—"}</strong> · đã kết thúc làm việc
            </p>
            <p className="rounded-lg bg-accent px-3 py-2 text-sm">
              Quyền xem hồ sơ bệnh nhân từ cơ sở cũ không đi theo bác sĩ. Hồ sơ bác sĩ đã lập ở cơ sở cũ vẫn thuộc cơ sở cũ. Tại{" "}
              {user.facility?.name ?? "cơ sở của bạn"}, bác sĩ đọc được hồ sơ do bệnh viện lưu trữ.
            </p>
          </div>
        ) : null}
      </FormSheet>
    </>
  );
}

type DoctorStatus = "active" | "pending" | "ended" | "revoked";

function statusOf(d: ManagedDoctor): DoctorStatus {
  if (d.practiceStatus === "LICENSE_REVOKED") return "revoked";
  if (d.practiceStatus === "ENDED") return "ended";
  return d.onChainStatus === "CONFIRMED" ? "active" : "pending";
}

const STATUS: Record<DoctorStatus, { label: string; dot: string; pill: string }> = {
  active: { label: "Đang làm việc", dot: "bg-[#22C55E]", pill: "bg-[#DCFCE7] text-[#166534]" },
  pending: { label: "Đang ghi nhận", dot: "bg-[#F59E0B]", pill: "bg-[#FEF3C7] text-[#92400E]" },
  ended: { label: "Đã kết thúc làm việc", dot: "bg-[#94A3B8]", pill: "bg-muted text-muted-foreground" },
  revoked: { label: "Bị thu hồi giấy phép", dot: "bg-destructive", pill: "bg-destructive-soft text-destructive" },
};

function StatusPill({ doctor }: { doctor: ManagedDoctor }) {
  const s = STATUS[statusOf(doctor)];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap", s.pill)}>
      <span className={cn("size-1.5 rounded-full", s.dot)} aria-hidden />
      {s.label}
    </span>
  );
}

/**
 * Quản lý bệnh viện kết thúc làm việc của bác sĩ tại cơ sở (nghỉ việc, chuyển công tác). Không phải chế tài:
 * giấy phép hành nghề còn nguyên, cơ sở khác tiếp nhận lại được.
 */
function EndEmploymentButton({ doctor, onDone }: { doctor: ManagedDoctor; onDone: () => void }) {
  const { user, keys } = useUnlocked();
  if (user.role !== "FACILITY_ADMIN" || statusOf(doctor) !== "active") return null;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" className="min-h-11">
          <LogOut aria-hidden /> Kết thúc làm việc
        </Button>
      }
      destructive
      title={`Kết thúc làm việc của ${doctorName(doctor.fullName)} tại ${user.facility?.name ?? "cơ sở"}?`}
      description={
        <div className="space-y-3">
          <p>{doctor.email}</p>
          <p className="font-medium text-foreground">Có hiệu lực ngay:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Bác sĩ không đăng nhập được, không lập hồ sơ, không mở hay xác nhận thông tin cấp cứu.</li>
            <li>Bác sĩ không còn đọc được hồ sơ bệnh viện lưu trữ, và mọi quyền xem hồ sơ bệnh nhân đã chia sẻ cho bác sĩ mất hiệu lực.</li>
            {doctor.isDutyLeader ? <li>Bác sĩ thôi trực lãnh đạo — cần phân công người khác.</li> : null}
            <li>Hồ sơ bác sĩ đã lập vẫn thuộc cơ sở: các bác sĩ đang làm việc tại cơ sở vẫn đọc và kiểm chứng được.</li>
          </ul>
          <p className="rounded-lg bg-accent px-3 py-2 text-sm">
            Giấy phép hành nghề không bị ảnh hưởng: cơ sở khác vẫn tiếp nhận được bác sĩ này. Thu hồi giấy phép là thẩm quyền của Sở Y tế.
          </p>
        </div>
      }
      confirmLabel="Ký số & kết thúc"
      onConfirm={async () => {
        if (!doctor.walletAddress) {
          toast.error("Bác sĩ chưa được ghi nhận xong.");
          return false;
        }
        try {
          const signedTx = await prepareAndSign(keys.wallet, "endDoctorEmployment", [doctor.walletAddress]);
          const res = await api.endDoctorEmployment(doctor.id, signedTx);
          toast.success(`Đã kết thúc làm việc của ${doctorName(doctor.fullName)}`, {
            description: res.deletedSharedKeys ? `Đã hủy ${res.deletedSharedKeys} quyền xem hồ sơ đang chia sẻ.` : undefined,
          });
          onDone();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}

/** Sở Y tế thu hồi giấy phép hành nghề (Luật KCB 2023 Điều 28) — vĩnh viễn trên toàn mạng lưới. */
function RevokeLicenseButton({ doctor, onDone }: { doctor: ManagedDoctor; onDone: () => void }) {
  const { user, keys } = useUnlocked();
  if (user.role !== "ADMIN" || doctor.licenseRevoked || statusOf(doctor) === "pending") return null;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" className="min-h-11 text-muted-foreground hover:bg-destructive-soft hover:text-destructive">
          <ShieldOff aria-hidden /> Thu hồi giấy phép
        </Button>
      }
      destructive
      title={`Thu hồi giấy phép hành nghề của ${doctorName(doctor.fullName)}?`}
      description={
        <div className="space-y-3">
          <p>
            {doctor.email}
            {doctor.facility ? ` · ${doctor.facility.name}` : ""}
          </p>
          <p className="font-medium text-foreground">Có hiệu lực ngay trên toàn mạng lưới:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Mọi quyền xem hồ sơ bệnh nhân đã chia sẻ cho bác sĩ này mất hiệu lực.</li>
            <li>Bác sĩ không thể lập hồ sơ, mở hay xác nhận thông tin cấp cứu.</li>
            <li>Không cơ sở nào tiếp nhận được bác sĩ này nữa.</li>
            <li>Hồ sơ bác sĩ đã ký trước đây vẫn được giữ nguyên và vẫn kiểm chứng được.</li>
          </ul>
          <p className="rounded-lg bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive">Không hoàn tác được.</p>
        </div>
      }
      typedConfirmation="THU HỒI"
      confirmLabel="Ký số & thu hồi"
      onConfirm={async () => {
        if (!doctor.walletAddress) {
          toast.error("Bác sĩ chưa được ghi nhận xong, chưa thể thu hồi.");
          return false;
        }
        try {
          const signedTx = await prepareAndSign(keys.wallet, "revokeDoctor", [doctor.walletAddress]);
          const res = await api.revokeDoctor(doctor.id, signedTx);
          toast.success(`Đã thu hồi giấy phép của ${doctorName(doctor.fullName)}`, {
            description: res.deletedSharedKeys ? `Đã hủy ${res.deletedSharedKeys} quyền xem hồ sơ đang chia sẻ.` : undefined,
          });
          onDone();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}

function DutyLeaderPill() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap text-primary">
      <UserCheck className="size-3.5" aria-hidden /> Trực lãnh đạo
    </span>
  );
}

/** Quản lý bệnh viện phân công bác sĩ trực lãnh đạo — người duy nhất được xác nhận các ca cấp cứu của cơ sở. */
function DutyLeaderButton({ doctor, current, onChanged }: { doctor: ManagedDoctor; current: ManagedDoctor | undefined; onChanged: () => void }) {
  const { user, keys } = useUnlocked();
  if (user.role !== "FACILITY_ADMIN" || doctor.isDutyLeader || statusOf(doctor) !== "active") return null;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" className="min-h-11">
          <UserCheck aria-hidden /> Giao trực lãnh đạo
        </Button>
      }
      title={`Phân công ${doctorName(doctor.fullName)} trực lãnh đạo?`}
      description={
        <div className="space-y-2">
          <p>
            Bác sĩ trực lãnh đạo là người được quyết định các trường hợp cấp cứu trong ca trực: bác sĩ này xác nhận sau các lần bác sĩ khác mở thông
            tin cấp cứu tại {user.facility?.name ?? "cơ sở"}.
          </p>
          {current ? <p>{doctorName(current.fullName)} sẽ thôi trực lãnh đạo.</p> : null}
        </div>
      }
      confirmLabel="Ký số & phân công"
      onConfirm={async () => {
        if (!doctor.walletAddress || !user.facility) {
          toast.error("Bác sĩ chưa được ghi nhận xong, chưa thể phân công.");
          return false;
        }
        try {
          const signedTx = await prepareAndSign(keys.wallet, "setDutyLeader", [facilityCodeToBytes32(user.facility.code), doctor.walletAddress]);
          await api.setDutyLeader(doctor.id, signedTx);
          toast.success(`${doctorName(doctor.fullName)} đang trực lãnh đạo`);
          onChanged();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}

/**
 * Bác sĩ đang làm việc nhưng chưa được giao khóa lưu trữ hồ sơ của bệnh viện (vd được thêm trước khi bệnh viện có
 * khóa) → chưa đọc được hồ sơ bệnh viện lưu trữ. Quản lý giao bổ sung ngay trên máy này.
 */
function MissingFacilityKeyNotice({ doctors, onDone }: { doctors: ManagedDoctor[]; onDone: () => void }) {
  const { user, keys } = useUnlocked();
  const [busy, setBusy] = useState(false);
  const missing = doctors.filter((d) => statusOf(d) === "active" && !d.hasFacilityKey && d.rsaPublicKey);
  if (user.role !== "FACILITY_ADMIN" || !missing.length) return null;

  const grantAll = async () => {
    setBusy(true);
    try {
      const pkcs8 = await facilityPrivateKeyForManager(user, keys);
      for (const d of missing) await api.grantFacilityKey(d.id, await sealFacilityKey(pkcs8, d.rsaPublicKey!));
      toast.success(`Đã cấp quyền đọc hồ sơ bệnh viện cho ${missing.length} bác sĩ`);
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="alert" className="mb-4 flex flex-col gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E] sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-start gap-2">
        <KeyRound className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {missing.map((d) => doctorName(d.fullName)).join(", ")} chưa đọc được hồ sơ do bệnh viện lưu trữ (chỉ xem được hồ sơ tự lập hoặc được bệnh
          nhân chia sẻ).
        </span>
      </p>
      <Button size="sm" className="min-h-11 shrink-0" onClick={() => void grantAll()} disabled={busy} aria-busy={busy}>
        <KeyRound aria-hidden /> Cấp quyền đọc hồ sơ
      </Button>
    </div>
  );
}

const FILTERS: Array<{ key: "all" | DoctorStatus; label: string }> = [
  { key: "all", label: "Tất cả" },
  { key: "active", label: "Đang làm việc" },
  { key: "pending", label: "Đang ghi nhận" },
  { key: "ended", label: "Đã kết thúc" },
  { key: "revoked", label: "Bị thu hồi" },
];

export default function AdminDoctorsPage() {
  const { user } = useUnlocked();
  const isAdmin = user.role === "ADMIN";
  const { data, error, isLoading, mutate } = useSWR("doctors:managed", api.listManagedDoctors);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | DoctorStatus>("all");

  const counts = useMemo(() => {
    const c = { all: 0, active: 0, pending: 0, ended: 0, revoked: 0 };
    for (const d of data?.items ?? []) {
      c.all++;
      c[statusOf(d)]++;
    }
    return c;
  }, [data]);

  const dutyLeader = data?.items.find((d) => d.isDutyLeader);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (d) => (status === "all" || statusOf(d) === status) && (!q || `${d.fullName} ${d.email} ${d.facility?.name ?? ""}`.toLowerCase().includes(q)),
    );
  }, [data, query, status]);

  const columns: Column<ManagedDoctor>[] = [
    {
      key: "name",
      header: "Bác sĩ",
      hideOnCard: true,
      cell: (d) => (
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
              statusOf(d) === "active" ? "bg-accent text-primary" : "bg-muted text-muted-foreground",
            )}
            aria-hidden
          >
            {initials(d.fullName)}
          </span>
          <div className="min-w-0">
            <p className={cn("truncate font-medium", statusOf(d) !== "active" && "text-muted-foreground")}>{doctorName(d.fullName)}</p>
            <p className="truncate text-sm text-muted-foreground">{d.email}</p>
            {isAdmin && d.facility ? <p className="truncate text-sm text-[#334155] xl:hidden">{d.facility.name}</p> : null}
          </div>
        </div>
      ),
    },
    ...(isAdmin ? [{ key: "facility", header: "Cơ sở", className: "hidden xl:table-cell xl:w-56", cell: (d: ManagedDoctor) => <span className="text-[#334155]">{d.facility?.name ?? "—"}</span> }] : []),
    {
      key: "status",
      header: "Trạng thái",
      className: "w-52",
      // Trực lãnh đạo là vai trò trong ca, đặt cạnh trạng thái (không chen vào tên) để cột tên không bao giờ tràn.
      cell: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill doctor={d} />
          {/* Thẻ mobile đã hiện nhãn ở tiêu đề thẻ. */}
          {d.isDutyLeader ? (
            <span className="hidden md:inline-flex">
              <DutyLeaderPill />
            </span>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={isAdmin ? "Bác sĩ & giấy phép hành nghề" : "Bác sĩ & phân công"}
        description={
          isAdmin
            ? "Toàn bộ bác sĩ trong mạng lưới. Bệnh viện tiếp nhận bác sĩ; Sở Y tế quản lý giấy phép hành nghề."
            : `Bác sĩ làm việc tại ${user.facility?.name ?? "cơ sở của bạn"}.`
        }
        actions={
          isAdmin ? undefined : (
            <div className="flex flex-wrap gap-2">
              <TransferInDoctor onDone={() => void mutate()} />
              <CreateDoctor onCreated={() => void mutate()} />
            </div>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const selected = status === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setStatus(f.key)}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors",
                  selected ? "border-primary bg-accent text-primary" : "bg-card text-[#334155] hover:bg-muted",
                )}
              >
                {f.label}
                <span className={cn("rounded-full px-2 text-caption tabular-nums", selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                  {isLoading ? "…" : counts[f.key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Tìm bác sĩ"
            placeholder={isAdmin ? "Tìm theo tên, email, cơ sở…" : "Tìm theo tên, email…"}
            className="h-11 pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {!isAdmin && !isLoading && !error ? (
        dutyLeader ? (
          <p className="mb-4 flex items-start gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-[#334155]">
            <UserCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>
              <strong className="font-semibold">{doctorName(dutyLeader.fullName)}</strong> đang trực lãnh đạo — người xác nhận các lần mở thông tin
              cấp cứu tại cơ sở.
            </span>
          </p>
        ) : (
          <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            Chưa phân công bác sĩ trực lãnh đạo. Các lần mở thông tin cấp cứu sẽ không có ai xác nhận trong ca trực cho tới khi phân công.
          </p>
        )
      ) : null}
      {!isLoading && !error && data ? <MissingFacilityKeyNotice doctors={data.items} onDone={() => void mutate()} /> : null}
      {counts.pending && status !== "pending" ? (
        <p className="mb-4 flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          {counts.pending} bác sĩ đang được ghi nhận vào mạng lưới. Tài khoản dùng được khi chuyển sang “Đang làm việc”, thường trong khoảng 1 phút.
        </p>
      ) : null}
      {isLoading ? (
        <ListSkeleton rows={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Stethoscope}
          title={data?.items.length ? "Không có bác sĩ phù hợp" : "Chưa có bác sĩ nào"}
          description={
            data?.items.length
              ? "Thử bỏ bộ lọc hoặc tìm bằng từ khóa khác."
              : isAdmin
                ? "Bác sĩ do các bệnh viện tiếp nhận sẽ hiện ở đây."
                : "Bấm “Thêm bác sĩ” để tiếp nhận bác sĩ đầu tiên."
          }
        />
      ) : (
        <ResponsiveTable
          rows={rows}
          columns={columns}
          rowKey={(d) => d.id}
          caption="Danh sách bác sĩ"
          // Quản lý bệnh viện có tới 2 nút/dòng (giao trực + kết thúc làm việc): màn rộng xếp cạnh nhau, màn hẹp xếp chồng.
          actionsClassName={isAdmin ? "w-52" : "w-56 xl:w-[25rem]"}
          cardTitle={(d) => (
            <div>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                {doctorName(d.fullName)}
                {d.isDutyLeader ? <DutyLeaderPill /> : null}
              </p>
              <p className="text-sm break-all text-muted-foreground">{d.email}</p>
            </div>
          )}
          cardActions={(d) => (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <DutyLeaderButton doctor={d} current={dutyLeader} onChanged={() => void mutate()} />
              <EndEmploymentButton doctor={d} onDone={() => void mutate()} />
              <RevokeLicenseButton doctor={d} onDone={() => void mutate()} />
            </div>
          )}
        />
      )}
    </>
  );
}
