"use client";

import { useState } from "react";
import useSWR from "swr";
import { Building2, KeyRound, Plus, Power, PowerOff } from "lucide-react";
import { toast } from "sonner";
import { EMAIL_RE, FormSheet, TextField } from "@/components/admin/FormSheet";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ResponsiveTable, type Column } from "@/components/ResponsiveTable";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { FacilityDto } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { wipe } from "@/lib/crypto/encoding";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { facilityCodeToBytes32 } from "@/lib/crypto/rawTx";
import { formatDate, shortHash } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,30}$/;

interface FacilityForm {
  code: string;
  name: string;
  address: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}
const EMPTY: FacilityForm = { code: "", name: "", address: "", adminName: "", adminEmail: "", adminPassword: "" };

function validate(f: FacilityForm): Partial<Record<keyof FacilityForm, string>> {
  const e: Partial<Record<keyof FacilityForm, string>> = {};
  if (!CODE_RE.test(f.code)) e.code = "Chỉ gồm chữ in hoa, số và dấu gạch ngang (2–31 ký tự), vd: BV-C.";
  if (f.name.trim().length < 3) e.name = "Tên cơ sở tối thiểu 3 ký tự.";
  if (f.adminName.trim().length < 2) e.adminName = "Nhập họ tên quản trị viên.";
  if (!EMAIL_RE.test(f.adminEmail.trim())) e.adminEmail = "Email không hợp lệ.";
  if (f.adminPassword.length < 8) e.adminPassword = "Mật khẩu tối thiểu 8 ký tự.";
  return e;
}

function CreateFacility({ onCreated }: { onCreated: () => void }) {
  const { keys } = useUnlocked();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FacilityForm>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = touched ? validate(form) : {};
  const set = (k: keyof FacilityForm) => (v: string) => setForm((f) => ({ ...f, [k]: k === "code" ? v.toUpperCase() : v }));

  const submit = async () => {
    setTouched(true);
    if (Object.keys(validate(form)).length) return;
    setBusy(true);
    let master: Uint8Array | null = null;
    try {
      // Khóa của QTV cơ sở được sinh NGAY trên máy Sở Y tế, bọc bằng mật khẩu khởi tạo — máy chủ không thấy khóa gốc.
      const acc = await generateAccountKeys(form.adminPassword);
      master = acc.masterKey;
      const signedTx = await prepareAndSign(keys.wallet, "registerFacility", [facilityCodeToBytes32(form.code), acc.walletAddress]);
      await api.createFacility({
        facilityCode: form.code.trim(),
        name: form.name.trim(),
        ...(form.address.trim() ? { address: form.address.trim() } : {}),
        admin: {
          email: form.adminEmail.trim(),
          fullName: form.adminName.trim(),
          password: form.adminPassword,
          walletAddress: acc.walletAddress,
          rsaPublicKey: acc.rsaPublicKey,
          encryptedKeyBundle: acc.encryptedKeyBundle,
        },
        signedTx,
      });
      toast.success(`Đã đăng ký cơ sở ${form.name.trim()} và cấp tài khoản quản trị.`);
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
        <Plus aria-hidden /> Đăng ký cơ sở
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Đăng ký cơ sở y tế"
        description="Cơ sở được ghi nhận trên sổ cái liên thông. Tài khoản quản trị cơ sở nhận khóa bảo mật sinh ngay trên máy này."
        submitLabel="Ký số & đăng ký"
        busy={busy}
        onSubmit={() => void submit()}
      >
        <TextField id="f-code" label="Mã cơ sở" value={form.code} onChange={set("code")} required error={errors.code} placeholder="BV-C" hint="Không đổi được sau khi đăng ký." />
        <TextField id="f-name" label="Tên cơ sở" value={form.name} onChange={set("name")} required error={errors.name} placeholder="Bệnh viện Đa khoa C" />
        <TextField id="f-addr" label="Địa chỉ" value={form.address} onChange={set("address")} />
        <Separator />
        <p className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-4 text-primary" aria-hidden /> Quản trị viên cơ sở
        </p>
        <TextField id="f-an" label="Họ tên" value={form.adminName} onChange={set("adminName")} required error={errors.adminName} />
        <TextField id="f-ae" label="Email đăng nhập" type="email" value={form.adminEmail} onChange={set("adminEmail")} required error={errors.adminEmail} autoComplete="off" />
        <TextField
          id="f-ap"
          label="Mật khẩu khởi tạo"
          type="password"
          value={form.adminPassword}
          onChange={set("adminPassword")}
          required
          error={errors.adminPassword}
          autoComplete="new-password"
          hint="Mật khẩu này cũng mở khóa bảo mật của quản trị viên. Hãy bàn giao an toàn."
        />
      </FormSheet>
    </>
  );
}

function StatusToggle({ facility, onChanged }: { facility: FacilityDto; onChanged: () => void }) {
  const { keys } = useUnlocked();
  const next = !facility.isActive;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" className={facility.isActive ? "text-destructive hover:text-destructive" : undefined}>
          {facility.isActive ? <PowerOff aria-hidden /> : <Power aria-hidden />} {facility.isActive ? "Tạm ngưng" : "Kích hoạt"}
        </Button>
      }
      destructive={facility.isActive}
      title={facility.isActive ? `Tạm ngưng ${facility.name}?` : `Kích hoạt lại ${facility.name}?`}
      description={
        facility.isActive
          ? "Bác sĩ thuộc cơ sở sẽ không thể tạo hồ sơ mới hay được cấp quyền mới cho tới khi cơ sở hoạt động trở lại."
          : "Cơ sở sẽ được phép hoạt động trở lại trên mạng lưới liên thông."
      }
      confirmLabel={facility.isActive ? "Ký số & tạm ngưng" : "Ký số & kích hoạt"}
      onConfirm={async () => {
        try {
          const signedTx = await prepareAndSign(keys.wallet, "setFacilityStatus", [facilityCodeToBytes32(facility.facilityCode), next]);
          await api.setFacilityStatus(facility.id, next, signedTx);
          toast.success(next ? "Đã kích hoạt cơ sở." : "Đã tạm ngưng cơ sở.");
          onChanged();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}

export default function AdminFacilitiesPage() {
  const { user } = useUnlocked();
  const { data, error, isLoading, mutate } = useSWR("facilities", api.listFacilities);
  const isAdmin = user.role === "ADMIN";

  const columns: Column<FacilityDto>[] = [
    {
      key: "name",
      header: "Cơ sở",
      className: "w-[34%]",
      hideOnCard: true,
      cell: (f) => (
        <div>
          <p className="font-medium">{f.name}</p>
          <p className="text-sm text-muted-foreground">{f.address ?? "—"}</p>
        </div>
      ),
    },
    { key: "code", header: "Mã", cell: (f) => <span className="tabular font-medium">{f.facilityCode}</span> },
    { key: "doctors", header: "Bác sĩ", cell: (f) => <span className="tabular">{f.activeDoctors}</span> },
    {
      key: "status",
      header: "Trạng thái",
      cell: (f) => (f.isActive ? <Badge variant="success">Đang hoạt động</Badge> : <Badge variant="destructive">Tạm ngưng</Badge>),
    },
    {
      key: "chain",
      header: "Ghi nhận",
      cell: (f) => (
        <span className="text-sm text-muted-foreground" title={f.txHash ?? undefined}>
          {formatDate(f.createdAt)} · {shortHash(f.txHash, 4, 4)}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        icon={Building2}
        title="Cơ sở y tế"
        description="Danh sách cơ sở tham gia mạng lưới liên thông hồ sơ sức khỏe."
        actions={isAdmin ? <CreateFacility onCreated={() => void mutate()} /> : null}
      />
      {isLoading ? (
        <ListSkeleton rows={4} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : !data?.items.length ? (
        <EmptyState icon={Building2} title="Chưa có cơ sở y tế nào" />
      ) : (
        <>
          <ResponsiveTable
            rows={data.items}
            columns={columns}
            rowKey={(f) => f.id}
            caption="Danh sách cơ sở y tế"
            cardTitle={(f) => (
              <div>
                <p className="font-semibold">{f.name}</p>
                <p className="text-sm text-muted-foreground">{f.address ?? "—"}</p>
              </div>
            )}
            cardActions={isAdmin ? (f) => <StatusToggle facility={f} onChanged={() => void mutate()} /> : undefined}
          />
          <TechnicalDetails
            className="mt-4"
            rows={data.items.map((f) => ({ label: `Giao dịch đăng ký ${f.facilityCode}`, value: f.txHash ?? "—", copy: f.txHash }))}
          />
        </>
      )}
    </>
  );
}
