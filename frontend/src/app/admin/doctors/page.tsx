"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Plus, Search, ShieldOff, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { EMAIL_RE, FormSheet, TextField } from "@/components/admin/FormSheet";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ResponsiveTable, type Column } from "@/components/ResponsiveTable";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ManagedDoctor } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { wipe } from "@/lib/crypto/encoding";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { facilityCodeToBytes32 } from "@/lib/crypto/rawTx";
import { initials, shortHash } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";

interface DoctorForm {
  fullName: string;
  email: string;
  password: string;
  facilityId: string;
}
const EMPTY: DoctorForm = { fullName: "", email: "", password: "", facilityId: "" };

function CreateDoctor({ onCreated }: { onCreated: () => void }) {
  const { user, keys } = useUnlocked();
  const isAdmin = user.role === "ADMIN";
  const facilities = useSWR(isAdmin ? "facilities" : null, api.listFacilities);
  const activeFacilities = (facilities.data?.items ?? []).filter((f) => f.isActive);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<DoctorForm>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const validate = (f: DoctorForm) => {
    const e: Partial<Record<keyof DoctorForm, string>> = {};
    if (f.fullName.trim().length < 2) e.fullName = "Nhập họ tên bác sĩ.";
    if (!EMAIL_RE.test(f.email.trim())) e.email = "Email không hợp lệ.";
    if (f.password.length < 8) e.password = "Mật khẩu tối thiểu 8 ký tự.";
    if (isAdmin && !f.facilityId) e.facilityId = "Chọn cơ sở y tế.";
    return e;
  };
  const errors = touched ? validate(form) : {};
  const set = (k: keyof DoctorForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setTouched(true);
    if (Object.keys(validate(form)).length) return;
    const facilityCode = isAdmin ? activeFacilities.find((f) => f.id === form.facilityId)?.facilityCode : user.facility?.code;
    if (!facilityCode) {
      toast.error("Không xác định được cơ sở y tế.");
      return;
    }
    setBusy(true);
    let master: Uint8Array | null = null;
    try {
      const acc = await generateAccountKeys(form.password);
      master = acc.masterKey;
      const signedTx = await prepareAndSign(keys.wallet, "registerDoctor", [facilityCodeToBytes32(facilityCode), acc.walletAddress]);
      await api.createDoctor({
        email: form.email.trim(),
        fullName: form.fullName.trim(),
        password: form.password,
        ...(isAdmin ? { facilityId: form.facilityId } : {}),
        walletAddress: acc.walletAddress,
        rsaPublicKey: acc.rsaPublicKey,
        encryptedKeyBundle: acc.encryptedKeyBundle,
        signedTx,
      });
      toast.success(`Đã cấp chứng chỉ số cho BS. ${form.fullName.trim()}.`);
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
        description="Ghi nhận chứng chỉ hành nghề trên sổ cái liên thông. Khóa bảo mật của bác sĩ được sinh ngay trên máy này và bọc bằng mật khẩu khởi tạo."
        submitLabel="Ký số & cấp chứng chỉ"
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
        {isAdmin ? (
          <div className="space-y-1.5">
            <Label htmlFor="d-fac">
              Cơ sở y tế <span className="text-destructive">*</span>
            </Label>
            <Select value={form.facilityId || undefined} onValueChange={set("facilityId")}>
              <SelectTrigger id="d-fac" className="w-full" aria-invalid={!!errors.facilityId}>
                <SelectValue placeholder={facilities.isLoading ? "Đang tải…" : "Chọn cơ sở"} />
              </SelectTrigger>
              <SelectContent>
                {activeFacilities.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name} ({f.facilityCode})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.facilityId ? (
              <p role="alert" className="text-sm text-destructive">
                {errors.facilityId}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="rounded-lg bg-accent p-3 text-[15px]">
            Bác sĩ thuộc cơ sở: <strong>{user.facility?.name}</strong>
          </p>
        )}
      </FormSheet>
    </>
  );
}

function RevokeButton({ doctor, onRevoked }: { doctor: ManagedDoctor; onRevoked: () => void }) {
  const { keys } = useUnlocked();
  if (!doctor.isActive) return <span className="text-sm text-muted-foreground">Đã thu hồi</span>;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" className="border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive">
          <ShieldOff aria-hidden /> Thu hồi chứng chỉ
        </Button>
      }
      destructive
      title={`Thu hồi chứng chỉ của BS. ${doctor.fullName}?`}
      description={
        <div className="space-y-2">
          <p>Ngay lập tức và trên toàn mạng lưới:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Mọi quyền xem hồ sơ bệnh nhân đã cấp cho bác sĩ này mất hiệu lực.</li>
            <li>Mọi khóa chia sẻ hồ sơ cho bác sĩ này bị hủy.</li>
            <li>Tài khoản bị khóa, không thể tạo hồ sơ hay tham gia cấp cứu.</li>
          </ul>
        </div>
      }
      typedConfirmation="THU HỒI"
      confirmLabel="Ký số & thu hồi"
      onConfirm={async () => {
        if (!doctor.walletAddress) {
          toast.error("Bác sĩ chưa có chứng chỉ số.");
          return false;
        }
        try {
          const signedTx = await prepareAndSign(keys.wallet, "revokeDoctor", [doctor.walletAddress]);
          const res = await api.revokeDoctor(doctor.id, signedTx);
          toast.success(`Đã thu hồi chứng chỉ. Hủy ${res.deletedSharedKeys} khóa chia sẻ.`);
          onRevoked();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}

export default function AdminDoctorsPage() {
  const { user } = useUnlocked();
  const { data, error, isLoading, mutate } = useSWR("doctors:managed", api.listManagedDoctors);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "revoked">("all");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (d) =>
        (status === "all" || (status === "active") === d.isActive) &&
        (!q || `${d.fullName} ${d.email} ${d.facility?.name ?? ""}`.toLowerCase().includes(q)),
    );
  }, [data, query, status]);

  const columns: Column<ManagedDoctor>[] = [
    {
      key: "name",
      header: "Bác sĩ",
      className: "w-[32%]",
      hideOnCard: true,
      cell: (d) => (
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-primary">{initials(d.fullName)}</span>
          <div className="min-w-0">
            <p className="font-medium">{d.fullName}</p>
            <p className="truncate text-sm text-muted-foreground">{d.email}</p>
          </div>
        </div>
      ),
    },
    { key: "facility", header: "Cơ sở", cell: (d) => d.facility?.name ?? "—" },
    {
      key: "status",
      header: "Chứng chỉ",
      cell: (d) =>
        d.isActive ? (
          d.onChainStatus === "CONFIRMED" ? (
            <Badge variant="success">Đang hành nghề</Badge>
          ) : (
            <Badge variant="warning">Đang ghi nhận</Badge>
          )
        ) : (
          <Badge variant="destructive">Đã thu hồi</Badge>
        ),
    },
    {
      key: "wallet",
      header: "Chứng chỉ số",
      cell: (d) => (
        <span className="tabular text-sm text-muted-foreground" title={d.walletAddress ?? undefined}>
          {shortHash(d.walletAddress, 4, 4)}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        icon={Stethoscope}
        title="Bác sĩ & chứng chỉ hành nghề"
        description={user.role === "ADMIN" ? "Toàn bộ bác sĩ trong mạng lưới." : `Bác sĩ thuộc ${user.facility?.name ?? "cơ sở của bạn"}.`}
        actions={<CreateDoctor onCreated={() => void mutate()} />}
      />
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative w-full md:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" aria-label="Tìm bác sĩ" placeholder="Tìm theo tên, email, cơ sở…" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <SelectTrigger className="w-full md:w-52" aria-label="Lọc trạng thái">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả trạng thái</SelectItem>
            <SelectItem value="active">Đang hành nghề</SelectItem>
            <SelectItem value="revoked">Đã thu hồi</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {isLoading ? (
        <ListSkeleton rows={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Stethoscope} title={data?.items.length ? "Không có bác sĩ phù hợp" : "Chưa có bác sĩ nào"} />
      ) : (
        <ResponsiveTable
          rows={rows}
          columns={columns}
          rowKey={(d) => d.id}
          caption="Danh sách bác sĩ"
          cardTitle={(d) => (
            <div>
              <p className="font-semibold">{d.fullName}</p>
              <p className="text-sm text-muted-foreground">{d.email}</p>
            </div>
          )}
          cardActions={(d) => <RevokeButton doctor={d} onRevoked={() => void mutate()} />}
        />
      )}
    </>
  );
}
