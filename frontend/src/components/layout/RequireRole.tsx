"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { KeyRound, Loader2, LockKeyhole, ShieldPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { UserRole } from "@/lib/api/types";
import { errorMessage } from "@/lib/api/client";
import { ROLE_HOME, hasPasswordUnlock, useSession } from "@/lib/session/SessionProvider";

function FullPageLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center" aria-busy="true">
      <div className="flex flex-col items-center gap-4">
        <span className="flex size-14 animate-pulse items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <ShieldPlus className="size-7" aria-hidden />
        </span>
        <Skeleton className="h-3 w-40" />
        <span className="sr-only">Đang tải</span>
      </div>
    </div>
  );
}

/** Phiên còn hạn nhưng khóa chưa mở trên tab này (vd vừa xóa khóa thiết bị). */
function UnlockScreen() {
  const { user, unlockWithPassword, logout } = useSession();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const canPassword = hasPasswordUnlock(user);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await unlockWithPassword(password);
      toast.success("Đã mở khóa bảo mật trên thiết bị này.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <span className="mb-2 flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <LockKeyhole className="size-6" aria-hidden />
          </span>
          <CardTitle className="text-xl">Mở khóa bảo mật</CardTitle>
          <CardDescription>
            Xin chào {user.fullName}. Hồ sơ sức khỏe được mã hóa trên thiết bị — cần mở khóa để xem.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canPassword ? (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="unlock-pw">Mật khẩu đăng nhập</Label>
                <Input id="unlock-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full" disabled={busy || !password}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
                Mở khóa
              </Button>
            </form>
          ) : (
            <Button asChild className="w-full">
              <Link href="/recovery">
                <KeyRound aria-hidden /> Khôi phục bằng mảnh khôi phục
              </Link>
            </Button>
          )}
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => {
              logout();
              router.replace("/login");
            }}
          >
            Đăng nhập tài khoản khác
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/** Bảo vệ cổng theo vai trò: chưa đăng nhập → /login; sai vai trò → về cổng đúng; khóa chưa mở → màn hình mở khóa. */
export function RequireRole({ roles, children }: { roles: readonly UserRole[]; children: ReactNode }) {
  const { status, user } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const allowed = !!user && roles.includes(user.role);

  useEffect(() => {
    if (status === "anonymous") router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (user && !roles.includes(user.role)) router.replace(ROLE_HOME[user.role]);
    else if (status === "locked" && user?.role === "PATIENT") router.replace(`/recovery?next=${encodeURIComponent(pathname)}`);
  }, [status, user, roles, router, pathname]);

  if (status === "loading" || status === "anonymous" || !allowed) return <FullPageLoading />;
  if (status === "locked") return user?.role === "PATIENT" ? <FullPageLoading /> : <UnlockScreen />;
  return <>{children}</>;
}
