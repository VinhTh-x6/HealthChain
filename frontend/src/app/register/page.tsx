"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, LockKeyhole, ShieldCheck, UserPlus } from "lucide-react";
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
import * as api from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/client";
import { generateAccountKeys } from "@/lib/crypto/keyBundle";
import { formatShareForQr, splitMasterKey } from "@/lib/crypto/recovery";
import { useSession } from "@/lib/session/SessionProvider";

type Step = "form" | "working" | "backup";

interface FieldErrors {
  fullName?: string;
  cccd?: string;
  email?: string;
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
  const [form, setForm] = useState({ fullName: "", cccd: "", email: "", password: "", confirm: "" });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [shares, setShares] = useState<{ s1: string; s2: string } | null>(null);
  const [savedConfirm, setSavedConfirm] = useState(false);

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = (): FieldErrors => {
    const e: FieldErrors = {};
    if (form.fullName.trim().length < 2) e.fullName = "Vui lòng nhập họ và tên.";
    if (!CCCD_REGEX.test(form.cccd)) e.cccd = "Số CCCD gồm đúng 12 chữ số.";
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) e.email = "Email không hợp lệ.";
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
      const keys = await generateAccountKeys(form.password);
      // Muối định danh chỉ dùng tại đây: máy chủ & Blockchain chỉ thấy mã ẩn danh, không thấy CCCD.
      const patientDidHash = computePatientDidHash(form.cccd, generatePatientSalt()).toLowerCase();
      const [s1, s2, s3] = splitMasterKey(keys.masterKey);

      setProgress({ value: 55, label: "Đang tạo tài khoản…" });
      const { token, user } = await api.register({
        email: form.email.trim(),
        password: form.password,
        fullName: form.fullName.trim(),
        cccd: form.cccd,
        patientDidHash,
        walletAddress: keys.walletAddress,
        rsaPublicKey: keys.rsaPublicKey,
        encryptedKeyBundle: keys.encryptedKeyBundle,
      });
      await startSession(token, user, keys.masterKey);

      setProgress({ value: 85, label: "Đang gửi mảnh khôi phục cho dịch vụ lưu ký…" });
      await api.setupRecovery({ custodyShare: s3 });
      setShares({ s1, s2 });
      setProgress({ value: 100, label: "Hoàn tất" });
      setStep("backup");
    } catch (err) {
      toast.error(errorMessage(err));
      setStep("form");
    }
  };

  if (step === "backup" && shares) {
    return (
      <AuthShell wide>
        <Card>
          <CardHeader>
            <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-success-soft text-success">
              <CheckCircle2 className="size-6" aria-hidden />
            </span>
            <CardTitle className="text-2xl">Lưu mã khôi phục tài khoản</CardTitle>
            <CardDescription className="text-pretty text-[15px]">
              Khóa bảo mật đã được chia thành 3 mảnh. Bất kỳ 2 mảnh nào cũng mở lại được tài khoản khi bạn mất điện thoại.
              Mảnh thứ 3 đã được gửi cho dịch vụ lưu ký (mở bằng mật khẩu của bạn).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <QrCard value={formatShareForQr(shares.s1)} title="Mảnh 1 — Bạn giữ" subtitle="In ra giấy hoặc lưu ảnh ở nơi an toàn." fileName="healthchain-manh-1" size={220} />
              <QrCard value={formatShareForQr(shares.s2)} title="Mảnh 2 — Người thân giữ" subtitle="Gửi cho người thân tin cậy (vợ/chồng, con…)." fileName="healthchain-manh-2" size={220} />
            </div>
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[15px] text-warning">
              <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden />
              Không chia sẻ cả 2 mảnh cho cùng một người. Mã này sẽ không hiển thị lại toàn bộ.
            </p>
            <label htmlFor="saved" className="flex min-h-11 cursor-pointer items-center gap-3">
              <Checkbox id="saved" checked={savedConfirm} onCheckedChange={(c) => setSavedConfirm(c === true)} />
              <span>Tôi đã lưu Mảnh 1 và gửi Mảnh 2 cho người thân</span>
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
    <AuthShell>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Tạo tài khoản bệnh nhân</CardTitle>
          <CardDescription>Khóa bảo mật được tạo ngay trên thiết bị này — máy chủ không thể đọc hồ sơ của bạn.</CardDescription>
        </CardHeader>
        <CardContent>
          {step === "working" ? (
            <div className="space-y-4 py-6 text-center" role="status" aria-live="polite">
              <Loader2 className="mx-auto size-8 animate-spin text-primary" aria-hidden />
              <p className="font-medium">{progress.label}</p>
              <Progress value={progress.value} />
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" noValidate>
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
                <p id="cccd-hint" className="text-sm text-muted-foreground">
                  Dùng để bác sĩ tra cứu tại quầy. Số CCCD không được lưu dạng đọc được.
                </p>
                <FieldError id="cccd-err" text={errors.cccd} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" inputMode="email" autoComplete="email" value={form.email} onChange={set("email")} aria-invalid={!!errors.email} aria-describedby="email-err" />
                <FieldError id="email-err" text={errors.email} />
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
                <span className="text-[15px]">
                  Tôi đồng ý cho hệ thống xử lý dữ liệu sức khỏe của tôi theo Nghị định 13/2023/NĐ-CP. Tôi hiểu rằng chỉ tôi mới quyết định ai được xem hồ sơ.
                </span>
              </label>
              <FieldError id="agree-err" text={errors.agree} />
              <Button type="submit" size="lg" className="w-full">
                <UserPlus aria-hidden /> Tạo tài khoản
              </Button>
              <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
                <ShieldCheck className="size-4" aria-hidden /> Không cần cài thêm ứng dụng hay ví điện tử
              </p>
            </form>
          )}
          <p className="mt-6 text-center text-[15px]">
            Đã có tài khoản?{" "}
            <Link href="/login" className="font-semibold text-primary hover:underline">
              Đăng nhập
            </Link>
          </p>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
