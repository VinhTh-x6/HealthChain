"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/client";
import { safeNext } from "@/lib/navigation";
import { useSession } from "@/lib/session/SessionProvider";

function LoginForm() {
  const { login } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const status = await login(email.trim(), password);
      const next = safeNext(params.get("next"));
      if (status === "locked") {
        toast.info("Thiết bị mới — hãy khôi phục khóa bảo mật để xem hồ sơ.");
        router.replace(`/recovery${next ? `?next=${encodeURIComponent(next)}` : ""}`);
        return;
      }
      toast.success("Đăng nhập thành công");
      router.replace(next ?? "/");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Đăng nhập</CardTitle>
        <CardDescription>Dành cho bệnh nhân, bác sĩ và quản trị viên cơ sở y tế.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" inputMode="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Mật khẩu</Label>
            <div className="relative">
              <Input
                id="password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-12"
                required
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-0 right-0"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              >
                {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </Button>
            </div>
          </div>
          {error ? (
            <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-[15px] text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" className="w-full" disabled={busy || !email || !password}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <LogIn aria-hidden />}
            {busy ? "Đang mở khóa bảo mật…" : "Đăng nhập"}
          </Button>
        </form>
        <div className="mt-6 space-y-2 text-center text-[15px]">
          <p>
            Bệnh nhân mới?{" "}
            <Link href="/register" className="font-semibold text-primary hover:underline">
              Tạo tài khoản
            </Link>
          </p>
          <p>
            Mất điện thoại / đổi máy?{" "}
            <Link href="/recovery" className="font-semibold text-primary hover:underline">
              Khôi phục tài khoản
            </Link>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <AuthShell>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
