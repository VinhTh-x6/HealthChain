"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RecordPreview } from "@/components/landing/RecordPreview";
import { Logo } from "@/components/layout/Logo";
import { ROLE_HOME, useSession } from "@/lib/session/SessionProvider";

const FEATURES = [
  { title: "Bạn làm chủ hồ sơ", text: "Hồ sơ được mã hóa ngay trên thiết bị. Chỉ người bạn cho phép mới đọc được." },
  { title: "Chia sẻ có thời hạn", text: "Cho bác sĩ xem đúng loại hồ sơ cần thiết, tự hết hạn và thu hồi tức thì." },
  { title: "Cấp cứu an toàn", text: "Khi khẩn cấp, 2 bác sĩ cùng xác nhận mới mở được Gói thông tin sinh tồn trong 2 giờ." },
  { title: "Chống sửa giả", text: "Mỗi hồ sơ có dấu xác thực, ai cũng có thể quét mã QR để kiểm chứng." },
];

export default function HomePage() {
  const { status, user } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "ready" && user) router.replace(ROLE_HOME[user.role]);
    if (status === "locked" && user?.role === "PATIENT") router.replace("/recovery");
  }, [status, user, router]);

  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Logo />
        <Link href="/login" className="inline-flex min-h-11 items-center px-2 text-[15px] font-medium text-foreground hover:text-primary">
          Đăng nhập
        </Link>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 pt-10 pb-24 sm:px-6 sm:pt-16 lg:px-8 lg:pt-20">
        <section className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-5">
            <p className="mb-4 text-[15px] text-primary">Hồ sơ sức khỏe liên cơ sở y tế</p>
            <h1 className="text-balance text-4xl leading-[1.1] font-semibold tracking-[-0.02em] sm:text-5xl">
              Hồ sơ sức khỏe của bạn, đọc được ở mọi bệnh viện bạn cho phép
            </h1>
            <p className="mt-5 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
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
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
              <Link href="/verify" className="inline-flex min-h-11 items-center gap-2 text-muted-foreground transition-colors duration-150 hover:text-primary">
                <QrCode className="size-4" aria-hidden /> Kiểm chứng hồ sơ bằng mã QR
              </Link>
              <Link href="/recovery" className="inline-flex min-h-11 items-center gap-2 text-muted-foreground transition-colors duration-150 hover:text-primary">
                <KeyRound className="size-4" aria-hidden /> Khôi phục khi mất máy
              </Link>
            </div>
          </div>
          <div className="lg:col-span-7">
            <RecordPreview />
          </div>
        </section>

        <section className="mt-20 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:mt-28 lg:grid-cols-4" aria-label="Tính năng">
          {FEATURES.map((f) => (
            <div key={f.title} className="border-t pt-5">
              <h2 className="font-medium">{f.title}</h2>
              <p className="mt-2 text-pretty text-[15px] text-muted-foreground">{f.text}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
