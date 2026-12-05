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
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { FacilityDto } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { wipe } from "@/lib/crypto/encoding";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { facilityCodeToBytes32 } from "@/lib/crypto/rawTx";
import { formatDate } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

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
  if (f.adminName.trim().length < 2) e.adminName = "Nhập họ tên người quản lý bệnh viện.";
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
      // Khóa của Quản lý bệnh viện được sinh NGAY trên máy Sở Y tế, bọc bằng mật khẩu khởi tạo — máy chủ không thấy khóa gốc.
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
      toast.success(`Đã đăng ký ${form.name.trim()}`, { description: "Tài khoản Quản lý bệnh viện đã được tạo." });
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
        description="Cơ sở được ghi nhận vào mạng lưới liên thông. Khóa bảo mật của người quản lý bệnh viện được tạo ngay trên máy này."
        submitLabel="Ký số & đăng ký"
        busy={busy}
        onSubmit={() => void submit()}
      >
        <TextField id="f-code" label="Mã cơ sở" value={form.code} onChange={set("code")} required error={errors.code} placeholder="BV-C" hint="Không đổi được sau khi đăng ký." />
        <TextField id="f-name" label="Tên cơ sở" value={form.name} onChange={set("name")} required error={errors.name} placeholder="Bệnh viện Đa khoa C" />
        <TextField id="f-addr" label="Địa chỉ" value={form.address} onChange={set("address")} />
        <Separator />
        <p className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-4 text-primary" aria-hidden /> Quản lý bệnh viện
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
          hint="Mật khẩu này cũng mở khóa bảo mật của người quản lý. Hãy bàn giao an toàn."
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
        <Button variant={facility.isActive ? "ghost" : "outline"} size="sm" className={cn("min-h-11 whitespace-nowrap", facility.isActive && "text-muted-foreground hover:bg-destructive-soft hover:text-destructive")}>
          {facility.isActive ? <PowerOff aria-hidden /> : <Power aria-hidden />} {facility.isActive ? "Đình chỉ hoạt động" : "Cho hoạt động lại"}
        </Button>
      }
      destructive={facility.isActive}
      title={facility.isActive ? `Đình chỉ hoạt động của ${facility.name}?` : `Cho ${facility.name} hoạt động trở lại?`}
      description={
        facility.isActive
          ? "Theo quyết định đình chỉ của cơ quan cấp phép. Bác sĩ thuộc cơ sở sẽ không thể tạo hồ sơ mới hay được cấp quyền mới cho tới khi cơ sở được hoạt động trở lại. Hồ sơ đã lưu vẫn được giữ nguyên."
          : "Cơ sở được hoạt động trở lại trên mạng lưới liên thông sau khi hết thời hạn hoặc được dỡ bỏ đình chỉ."
      }
      confirmLabel={facility.isActive ? "Ký số & đình chỉ" : "Ký số & cho hoạt động lại"}
      onConfirm={async () => {
        try {
          const signedTx = await prepareAndSign(keys.wallet, "setFacilityStatus", [facilityCodeToBytes32(facility.facilityCode), next]);
          await api.setFacilityStatus(facility.id, next, signedTx);
          toast.success(next ? `${facility.name} đã hoạt động trở lại` : `Đã đình chỉ hoạt động của ${facility.name}`);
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
      hideOnCard: true,
      cell: (f) => (
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary" aria-hidden>
            <Building2 className="size-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <p className="font-medium">{f.name}</p>
            <p className="text-sm font-medium text-[#334155] xl:hidden">
              {f.facilityCode} · {f.activeDoctors} bác sĩ
            </p>
            <p className="text-sm text-muted-foreground">{f.address ?? "Chưa có địa chỉ"}</p>
          </div>
        </div>
      ),
    },
    { key: "code", header: "Mã", className: "hidden w-24 xl:table-cell", cell: (f) => <span className="tabular font-medium">{f.facilityCode}</span> },
    { key: "doctors", header: "Số bác sĩ", className: "hidden w-28 whitespace-nowrap xl:table-cell", cell: (f) => <span className="tabular">{f.activeDoctors}</span> },
    {
      key: "status",
      header: "Trạng thái",
      className: "w-40",
      cell: (f) => (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap",
            f.isActive ? "bg-[#DCFCE7] text-[#166534]" : "bg-muted text-muted-foreground",
          )}
        >
          <span className={cn("size-1.5 rounded-full", f.isActive ? "bg-[#22C55E]" : "bg-[#94A3B8]")} aria-hidden />
          {f.isActive ? "Đang hoạt động" : "Đình chỉ hoạt động"}
        </span>
      ),
    },
    {
      key: "chain",
      header: "Tham gia từ",
      className: "hidden w-32 whitespace-nowrap 2xl:table-cell",
      cell: (f) => <span className="text-sm text-muted-foreground tabular-nums">{formatDate(f.createdAt)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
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
            actionsClassName="w-56"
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
