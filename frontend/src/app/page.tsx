"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileCheck2, HeartPulse, KeyRound, QrCode, Share2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Logo } from "@/components/layout/Logo";
import { ROLE_HOME, useSession } from "@/lib/session/SessionProvider";

const FEATURES = [
  { icon: ShieldCheck, title: "Bạn làm chủ hồ sơ", text: "Hồ sơ được mã hóa ngay trên thiết bị. Chỉ người bạn cho phép mới đọc được." },
  { icon: Share2, title: "Chia sẻ có thời hạn", text: "Cho bác sĩ xem đúng loại hồ sơ cần thiết, tự hết hạn và thu hồi tức thì." },
  { icon: HeartPulse, title: "Cấp cứu an toàn", text: "Khi khẩn cấp, 2 bác sĩ cùng xác nhận mới mở được Gói thông tin sinh tồn trong 2 giờ." },
  { icon: FileCheck2, title: "Chống sửa giả", text: "Mỗi hồ sơ có dấu xác thực — ai cũng có thể quét mã QR để kiểm chứng." },
];

export default function HomePage() {
  const { status, user } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "ready" && user) router.replace(ROLE_HOME[user.role]);
    if (status === "locked" && user?.role === "PATIENT") router.replace("/recovery");
  }, [status, user, router]);

  return (
    <div className="min-h-dvh bg-gradient-to-b from-accent via-background to-background">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo />
        <Button asChild variant="outline">
          <Link href="/login">Đăng nhập</Link>
        </Button>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 pt-10 pb-24 sm:px-6 sm:pt-16">
        <section className="max-w-2xl">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary-hover">
            <ShieldCheck className="size-4" aria-hidden /> Hồ sơ sức khỏe liên cơ sở y tế
          </p>
          <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-5xl">
            Hồ sơ sức khỏe của bạn — an toàn, liền mạch giữa các bệnh viện
          </h1>
          <p className="mt-4 text-pretty text-lg text-muted-foreground">
            Một nơi lưu giữ kết quả khám, xét nghiệm, đơn thuốc. Bạn quyết định ai được xem và trong bao lâu.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg">
              <Link href="/register">Tạo tài khoản bệnh nhân</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/login">Tôi đã có tài khoản</Link>
            </Button>
          </div>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[15px]">
            <Link href="/verify" className="inline-flex min-h-11 items-center gap-2 font-medium text-primary hover:underline">
              <QrCode className="size-4" aria-hidden /> Kiểm chứng hồ sơ bằng mã QR
            </Link>
            <Link href="/recovery" className="inline-flex min-h-11 items-center gap-2 font-medium text-primary hover:underline">
              <KeyRound className="size-4" aria-hidden /> Khôi phục khi mất máy
            </Link>
          </div>
        </section>
        <section className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Tính năng">
          {FEATURES.map((f) => (
            <Card key={f.title}>
              <CardContent>
                <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-accent text-primary">
                  <f.icon className="size-5" aria-hidden />
                </span>
                <h2 className="font-semibold">{f.title}</h2>
                <p className="mt-1 text-pretty text-[15px] text-muted-foreground">{f.text}</p>
              </CardContent>
            </Card>
          ))}
        </section>
      </main>
    </div>
  );
}
