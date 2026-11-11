"use client";

import { Suspense, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, CheckCircle2, FileJson, KeyRound, Loader2, LogIn, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { ShareInput } from "@/components/ShareInput";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { DEMO_MODE, errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { recoverMasterKey } from "@/lib/crypto/recovery";
import { safeNext } from "@/lib/navigation";
import { ROLE_HOME, hasPasswordUnlock, useSession } from "@/lib/session/SessionProvider";

function SignInStep() {
  const { login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-[15px] text-muted-foreground">Bước 1: Đăng nhập để xác định tài khoản cần khôi phục.</p>
      <div className="space-y-2">
        <Label htmlFor="r-email">Email</Label>
        <Input id="r-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="r-pw">Mật khẩu</Label>
        <Input id="r-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>
      <Button type="submit" className="w-full" disabled={busy || !email || !password}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <LogIn aria-hidden />} Tiếp tục
      </Button>
    </form>
  );
}

function SharesStep() {
  const { user, unlockWithMasterKey } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [shareA, setShareA] = useState("");
  const [shareB, setShareB] = useState("");
  const [custodyPw, setCustodyPw] = useState("");
  const [busy, setBusy] = useState<"custody" | "unlock" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const fill = (share: string) => {
    if (!shareA.trim()) setShareA(share);
    else setShareB(share);
  };

  const fetchCustody = async () => {
    setBusy("custody");
    try {
      const { share } = await api.fetchCustodyShare(custodyPw);
      fill(share);
      setCustodyPw("");
      toast.success("Đã nhận mảnh khôi phục từ dịch vụ lưu ký.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const loadDemoFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const json = JSON.parse(await file.text()) as { patient?: { masterKeyShares?: { share1?: string; share2?: string } } };
      const s = json.patient?.masterKeyShares;
      if (!s?.share1 || !s.share2) throw new Error();
      setShareA(s.share1);
      setShareB(s.share2);
      toast.success("Đã nạp Mảnh 1 & Mảnh 2 từ tệp demo.");
    } catch {
      toast.error("Tệp không đúng định dạng demo-secrets.json.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("unlock");
    try {
      const mk = recoverMasterKey([shareA, shareB]);
      await unlockWithMasterKey(mk);
      toast.success("Khôi phục thành công! Khóa bảo mật đã được lưu trên thiết bị này.");
      router.replace(safeNext(params.get("next")) ?? (user ? ROLE_HOME[user.role] : "/"));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-[15px] text-muted-foreground">
        Xin chào <span className="font-semibold text-foreground">{user?.fullName}</span>. Nhập <strong>2 trong 3</strong> mảnh khôi phục bất kỳ.
      </p>

      <div className="rounded-xl border bg-muted/40 p-4">
        <p className="mb-2 flex items-center gap-2 font-semibold">
          <Building2 className="size-4 text-primary" aria-hidden /> Mảnh 3 — Dịch vụ lưu ký
        </p>
        <p className="mb-3 text-sm text-muted-foreground">Nhập lại mật khẩu để nhận mảnh do hệ thống lưu giữ hộ bạn.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Label htmlFor="custody-pw" className="sr-only">
            Mật khẩu
          </Label>
          <Input id="custody-pw" type="password" autoComplete="current-password" placeholder="Mật khẩu" value={custodyPw} onChange={(e) => setCustodyPw(e.target.value)} />
          <Button type="button" variant="outline" onClick={fetchCustody} disabled={!custodyPw || busy !== null}>
            {busy === "custody" ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
            Lấy mảnh lưu ký
          </Button>
        </div>
      </div>

      <form onSubmit={unlock} className="space-y-5">
        <ShareInput label="Mảnh khôi phục thứ nhất" hint="Ví dụ: Mảnh 1 bạn đã in / lưu ảnh." value={shareA} onChange={setShareA} />
        <ShareInput label="Mảnh khôi phục thứ hai" hint="Ví dụ: Mảnh 2 của người thân, hoặc mảnh lưu ký ở trên." value={shareB} onChange={setShareB} />
        {DEMO_MODE ? (
          <div className="rounded-lg border border-dashed border-warning/50 bg-warning-soft/40 p-3">
            <Button type="button" variant="ghost" className="text-warning" onClick={() => fileRef.current?.click()}>
              <FileJson aria-hidden /> Demo: nạp tệp demo-secrets.json
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} onChange={(e) => loadDemoFile(e.target.files?.[0])} />
            <p className="px-3 text-xs text-muted-foreground">Tệp do lệnh seed tạo tại backend/prisma/demo-output/ — chỉ dùng cho môi trường thử nghiệm.</p>
          </div>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={!shareA.trim() || !shareB.trim() || busy !== null}>
          {busy === "unlock" ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />}
          Khôi phục tài khoản
        </Button>
      </form>
    </div>
  );
}

function RecoveryContent() {
  const { status, user, logout } = useSession();
  return (
    <Card>
      <CardHeader>
        <span className="mb-1 flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
          <KeyRound className="size-6" aria-hidden />
        </span>
        <CardTitle className="text-2xl">Khôi phục tài khoản</CardTitle>
        <CardDescription>Dùng khi đổi điện thoại, mất máy hoặc đăng nhập trên trình duyệt mới.</CardDescription>
      </CardHeader>
      <CardContent>
        {status === "loading" ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-primary" aria-label="Đang tải" />
          </div>
        ) : status === "anonymous" ? (
          <SignInStep />
        ) : status === "ready" && user ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto size-10 text-success" aria-hidden />
            <p>Thiết bị này đã có khóa bảo mật của {user.fullName}.</p>
            <Button asChild className="w-full">
              <Link href={ROLE_HOME[user.role]}>Vào trang của tôi</Link>
            </Button>
          </div>
        ) : user && hasPasswordUnlock(user) && user.role !== "PATIENT" ? (
          <div className="space-y-4 text-center">
            <p>Tài khoản {user.fullName} mở khóa bằng mật khẩu đăng nhập.</p>
            <Button asChild className="w-full">
              <Link href={ROLE_HOME[user.role]}>Tiếp tục</Link>
            </Button>
          </div>
        ) : (
          <SharesStep />
        )}
        {status === "locked" ? (
          <>
            <Separator className="my-6" />
            <Button variant="ghost" className="w-full" onClick={logout}>
              Dùng tài khoản khác
            </Button>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function RecoveryPage() {
  return (
    <AuthShell wide>
      <Suspense>
        <RecoveryContent />
      </Suspense>
    </AuthShell>
  );
}
