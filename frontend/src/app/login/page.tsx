"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, FileText, Loader2, QrCode, Smartphone, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { IDLE_MINUTES, LOGOUT_REASON_KEY } from "@/components/layout/IdleLogout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/client";
import { safeNext } from "@/lib/navigation";
import { ROLE_HOME, useSession } from "@/lib/session/SessionProvider";

/** Những việc bệnh nhân làm được — đặt cạnh biểu mẫu trên laptop (như trang đăng nhập MyChart). Chỉ ghi tính năng đã có. */
const CAN_DO = [
  { icon: FileText, title: "Xem kết quả khám, xét nghiệm", text: "Hồ sơ từ các bệnh viện bạn từng khám, ở cùng một nơi." },
  { icon: UserCheck, title: "Chia sẻ có thời hạn", text: "Chọn bác sĩ, loại hồ sơ và số ngày được xem. Thu hồi lúc nào cũng được." },
  { icon: QrCode, title: "Kiểm chứng bằng mã QR", text: "Biết ngay hồ sơ có đúng là bản gốc bác sĩ đã ký." },
  { icon: Smartphone, title: "Đổi máy không mất hồ sơ", text: "Chỉ cần đăng nhập, hồ sơ tự mở lại trên máy mới." },
];

function CanDoList() {
  return (
    <section aria-labelledby="can-do-h">
      <h2 id="can-do-h" className="text-lg font-semibold">
        Với HealthChain, bạn có thể
      </h2>
      <ul className="mt-6 space-y-5">
        {CAN_DO.map((c) => (
          <li key={c.title} className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-primary shadow-[0_1px_2px_rgba(15,23,42,0.06)]">
              <c.icon className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <div className="pt-0.5">
              <p className="font-medium">{c.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{c.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LoginForm() {
  const { login, status, user } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Vừa bị tự đăng xuất vì để máy lâu không dùng → nói rõ lý do thay vì để người dùng tưởng bị lỗi.
  // Form chỉ dựng phía trình duyệt (nằm trong Suspense vì useSearchParams) nên đọc thẳng sessionStorage được.
  const [idleOut] = useState(() => {
    try {
      return typeof window !== "undefined" && window.sessionStorage.getItem(LOGOUT_REASON_KEY) === "idle";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(LOGOUT_REASON_KEY);
    } catch {
      // Bỏ qua: chỉ là thông báo.
    }
  }, []);

  // Vào thẳng cổng của vai trò, không đi vòng qua trang chủ (tránh trang giới thiệu chớp lên rồi mới chuyển).
  useEffect(() => {
    if (signedIn && status === "ready" && user) router.replace(safeNext(params.get("next")) ?? ROLE_HOME[user.role]);
  }, [signedIn, status, user, router, params]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Nút luôn bấm được (không làm mờ khi ô trống, trông như bị hỏng); thiếu thông tin thì nói rõ thiếu gì.
    if (!email.trim() || !password) {
      setError(!email.trim() ? "Nhập email để đăng nhập." : "Nhập mật khẩu để đăng nhập.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await login(email.trim(), password);
      const next = safeNext(params.get("next"));
      if (result === "locked") {
        toast.info("Chưa mở được hồ sơ trên điện thoại này. Dùng mã QR khôi phục để mở lại.");
        router.replace(`/recovery${next ? `?next=${encodeURIComponent(next)}` : ""}`);
        return;
      }
      // Giữ nút ở trạng thái "Đang mở hồ sơ…" cho tới khi trang cổng hiện ra.
      setSignedIn(true);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="text-title font-semibold">Đăng nhập</h1>
      {idleOut ? (
        <p role="status" className="mt-1.5 text-balance text-base text-foreground">
          Bạn đã được đăng xuất vì {IDLE_MINUTES} phút không thao tác. Đăng nhập lại để tiếp tục.
        </p>
      ) : (
        <p className="mt-1.5 text-balance text-base text-muted-foreground">Xem hồ sơ sức khỏe của bạn và quyết định ai được xem.</p>
      )}

      <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
        <div>
          <Label htmlFor="email" className="mb-1.5 block text-sm">
            Email
          </Label>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 rounded-xl"
            required
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between gap-3">
            <Label htmlFor="password" className="text-sm">
              Mật khẩu
            </Label>
            <Link href="/recovery" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
              Quên mật khẩu?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 rounded-xl pr-12"
              required
            />
            <button
              type="button"
              className="absolute top-0.5 right-0.5 flex size-11 items-center justify-center rounded-[10px] text-muted-foreground hover:bg-muted"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
            >
              {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
            </button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="rounded-xl bg-destructive-soft px-3.5 py-2.5 text-base text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="h-[52px] w-full rounded-xl text-base font-semibold" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {busy ? "Đang mở hồ sơ…" : "Đăng nhập"}
        </Button>
      </form>

      <p className="mt-6 text-center text-base">
        Chưa có tài khoản?{" "}
        <Link href="/register" className="-my-2.5 inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
          Đăng ký
        </Link>
      </p>
    </>
  );
}

export default function LoginPage() {
  return (
    <AuthShell aside={<CanDoList />}>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
