"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, LockKeyhole, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { CCCD_REGEX, computePatientDidHash, generatePatientSalt } from "@healthchain/shared/crypto";
import { AuthShell } from "@/components/layout/AuthShell";
import { QrCard } from "@/components/QrCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import * as api from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/client";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { createRecoverySet, formatShareForQr } from "@/lib/crypto/recovery";
import { GENDER_VI } from "@/lib/format";
import { localDate } from "@/lib/fhirForm";
import { useSession } from "@/lib/session/SessionProvider";

type Step = "form" | "working" | "backup";

interface FieldErrors {
  fullName?: string;
  cccd?: string;
  email?: string;
  birthDate?: string;
  gender?: string;
  password?: string;
  confirm?: string;
  agree?: string;
}

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} className="text-sm text-destructive">
      {text}
    </p>
  ) : null;
}

export default function RegisterPage() {
  const { startSession } = useSession();
  const router = useRouter();
  const [step, setStep] = useState<Step>("form");
  const [progress, setProgress] = useState({ value: 0, label: "" });
  const [form, setForm] = useState({ fullName: "", cccd: "", email: "", birthDate: "", gender: "" as "" | keyof typeof GENDER_VI, password: "", confirm: "" });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [qrShare, setQrShare] = useState<string | null>(null);
  const [savedConfirm, setSavedConfirm] = useState(false);

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = (): FieldErrors => {
    const e: FieldErrors = {};
    if (form.fullName.trim().length < 2) e.fullName = "Vui lòng nhập họ và tên.";
    if (!CCCD_REGEX.test(form.cccd)) e.cccd = "Số CCCD gồm đúng 12 chữ số.";
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) e.email = "Email không hợp lệ.";
    if (!form.birthDate || form.birthDate < "1900-01-01" || form.birthDate > localDate(new Date())) e.birthDate = "Vui lòng chọn ngày sinh.";
    if (!form.gender) e.gender = "Vui lòng chọn giới tính.";
    if (form.password.length < 8) e.password = "Mật khẩu tối thiểu 8 ký tự.";
    if (form.confirm !== form.password) e.confirm = "Mật khẩu nhập lại không khớp.";
    if (!agree) e.agree = "Bạn cần đồng ý để tiếp tục.";
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    setStep("working");
    try {
      setProgress({ value: 15, label: "Đang tạo khóa bảo mật trên thiết bị…" });
      // Bệnh nhân: KHÔNG bọc nguyên khóa bằng mật khẩu. Khóa tách 3 mảnh: mã QR (giữ ở nhà),
      // mảnh bọc bằng mật khẩu (trong gói khóa), mảnh lưu ký → đổi máy chỉ cần mật khẩu.
      const keys = await generateAccountKeys();
      const recovery = await createRecoverySet(keys.masterKey, form.password);
      // Muối định danh chỉ dùng tại đây: máy chủ & Blockchain chỉ thấy mã ẩn danh, không thấy CCCD.
      const patientDidHash = computePatientDidHash(form.cccd, generatePatientSalt()).toLowerCase();

      setProgress({ value: 55, label: "Đang tạo tài khoản…" });
      const { token, user } = await api.register({
        email: form.email.trim(),
        password: form.password,
        fullName: form.fullName.trim(),
        birthDate: form.birthDate,
        gender: form.gender as keyof typeof GENDER_VI,
        cccd: form.cccd,
        patientDidHash,
        walletAddress: keys.walletAddress,
        rsaPublicKey: keys.rsaPublicKey,
        encryptedKeyBundle: { ...keys.encryptedKeyBundle, passwordShare: recovery.passwordShare },
      });
      await startSession(token, user, keys.masterKey);

      setProgress({ value: 85, label: "Đang thiết lập khôi phục tài khoản…" });
      await api.setupRecovery({ custodyShare: recovery.custodyShare, recoveryProof: recovery.recoveryProof });
      setQrShare(recovery.qrShare);
      setProgress({ value: 100, label: "Hoàn tất" });
      setStep("backup");
    } catch (err) {
      toast.error(errorMessage(err));
      setStep("form");
    }
  };

  if (step === "backup" && qrShare) {
    return (
      <AuthShell>
        <Card>
          <CardHeader>
            <CheckCircle2 className="mb-1 size-6 text-success" aria-hidden />
            <CardTitle className="text-title">Lưu mã QR khôi phục</CardTitle>
            <CardDescription className="text-pretty text-base">
              Đổi điện thoại thì bạn chỉ cần đăng nhập bằng mật khẩu. Mã QR này dùng khi bạn <strong>quên mật khẩu</strong>: có mã là đặt
              được mật khẩu mới mà không mất hồ sơ.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <QrCard value={formatShareForQr(qrShare)} title="Mã QR khôi phục" subtitle="In ra giấy hoặc lưu ảnh ở nơi an toàn." fileName="healthchain-ma-khoi-phuc" size={220} />
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-base text-warning">
              <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden />
              Ai có mã này và email của bạn đều đặt lại được mật khẩu. Hãy cất như cất giấy tờ quan trọng. Mã chỉ hiển thị một lần.
            </p>
            <label htmlFor="saved" className="flex min-h-11 cursor-pointer items-center gap-3">
              <Checkbox id="saved" checked={savedConfirm} onCheckedChange={(c) => setSavedConfirm(c === true)} />
              <span>Tôi đã lưu mã QR khôi phục</span>
            </label>
            <Button size="lg" className="w-full" disabled={!savedConfirm} onClick={() => router.replace("/patient")}>
              Vào Hồ sơ sức khỏe của tôi
            </Button>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  return (
    <AuthShell wide>
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="text-title font-bold">Tạo tài khoản bệnh nhân</h1>
        <p className="mt-1.5 text-base text-muted-foreground">
          Khóa bảo mật được tạo ngay trên thiết bị này, máy chủ không đọc được hồ sơ của bạn.
        </p>
        <div className="mt-6">
          {step === "working" ? (
            <div className="space-y-4 py-6 text-center" role="status" aria-live="polite">
              <Loader2 className="mx-auto size-8 animate-spin text-primary" aria-hidden />
              <p className="font-medium">{progress.label}</p>
              <Progress value={progress.value} />
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fullName">Họ và tên</Label>
                  <Input id="fullName" autoComplete="name" value={form.fullName} onChange={set("fullName")} aria-invalid={!!errors.fullName} aria-describedby="fullName-err" />
                  <FieldError id="fullName-err" text={errors.fullName} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cccd">Số CCCD</Label>
                  <Input
                    id="cccd"
                    inputMode="numeric"
                    maxLength={12}
                    value={form.cccd}
                    onChange={(e) => setForm((f) => ({ ...f, cccd: e.target.value.replace(/\D/g, "") }))}
                    aria-invalid={!!errors.cccd}
                    aria-describedby="cccd-hint cccd-err"
                  />
                  <FieldError id="cccd-err" text={errors.cccd} />
                </div>
                <p id="cccd-hint" className="-mt-2 text-sm text-muted-foreground sm:col-span-2">
                  Số CCCD dùng để bác sĩ tra cứu tại quầy và không được lưu dạng đọc được.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" inputMode="email" autoComplete="email" value={form.email} onChange={set("email")} aria-invalid={!!errors.email} aria-describedby="email-err" />
                  <FieldError id="email-err" text={errors.email} />
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="birthDate">Ngày sinh</Label>
                    <Input
                      id="birthDate"
                      type="date"
                      autoComplete="bday"
                      min="1900-01-01"
                      max={localDate(new Date())}
                      value={form.birthDate}
                      onChange={set("birthDate")}
                      aria-invalid={!!errors.birthDate}
                      aria-describedby="birthDate-err"
                    />
                    <FieldError id="birthDate-err" text={errors.birthDate} />
                  </div>
                  {/* flex + gap: ô chọn có kèm thẻ <select> ẩn (định vị tuyệt đối) — space-y sẽ cộng thêm lề thừa dưới ô. */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="gender">Giới tính</Label>
                    <Select value={form.gender || undefined} onValueChange={(v) => setForm((f) => ({ ...f, gender: v as keyof typeof GENDER_VI }))}>
                      <SelectTrigger id="gender" className="w-full" aria-invalid={!!errors.gender} aria-describedby="gender-err">
                        <SelectValue placeholder="Chọn" />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(GENDER_VI) as (keyof typeof GENDER_VI)[]).map((g) => (
                          <SelectItem key={g} value={g}>
                            {GENDER_VI[g]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldError id="gender-err" text={errors.gender} />
                  </div>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="password">Mật khẩu</Label>
                  <Input id="password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} aria-invalid={!!errors.password} aria-describedby="password-err" />
                  <FieldError id="password-err" text={errors.password} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirm">Nhập lại mật khẩu</Label>
                  <Input id="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set("confirm")} aria-invalid={!!errors.confirm} aria-describedby="confirm-err" />
                  <FieldError id="confirm-err" text={errors.confirm} />
                </div>
              </div>
              <label htmlFor="agree" className="flex cursor-pointer items-start gap-3 rounded-lg border bg-muted/50 p-3">
                <Checkbox id="agree" className="mt-0.5" checked={agree} onCheckedChange={(c) => setAgree(c === true)} />
                <span className="text-base">
                  Tôi đồng ý với{" "}
                  <Link href="/terms" target="_blank" className="font-medium text-primary underline-offset-2 hover:underline">
                    Điều khoản sử dụng
                  </Link>{" "}
                  và{" "}
                  <Link href="/privacy" target="_blank" className="font-medium text-primary underline-offset-2 hover:underline">
                    Chính sách quyền riêng tư
                  </Link>
                  , cho phép xử lý dữ liệu sức khỏe theo <span className="whitespace-nowrap">Nghị định 13/2023/NĐ-CP</span>.
                </span>
              </label>
              <FieldError id="agree-err" text={errors.agree} />
              <Button type="submit" size="lg" className="w-full">
                <UserPlus aria-hidden /> Tạo tài khoản
              </Button>
            </form>
          )}
          <p className="mt-4 text-center text-base">
            Đã có tài khoản?{" "}
            <Link href="/login" className="-my-2.5 inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
              Đăng nhập
            </Link>
          </p>
        </div>
      </div>
    </AuthShell>
  );
}
