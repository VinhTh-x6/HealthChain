"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, History, Siren, Smartphone } from "lucide-react";
import { DemoRoleSwitcher } from "@/components/DemoRoleSwitcher";
import { Button } from "@/components/ui/button";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { FOOTER_LINKS } from "@/components/layout/AuthShell";
import { Logo } from "@/components/layout/Logo";
import { ROLE_HOME, useSession } from "@/lib/session/SessionProvider";

const FEATURES = [
  { icon: Building2, title: "Liên thông nhiều bệnh viện", text: "Hồ sơ lập ở bệnh viện này, bác sĩ bệnh viện khác vẫn đọc được khi bạn cho phép." },
  { icon: Siren, title: "Cấp cứu an toàn", text: "Khi khẩn cấp, bác sĩ cấp cứu xem ngay gói thông tin sinh tồn trong 2 giờ, sau đó được xác nhận và kiểm tra lại." },
  { icon: History, title: "Sửa có dấu vết", text: "Đính chính luôn tạo phiên bản mới. Bản cũ vẫn được giữ để đối chiếu, không ai xóa lén được." },
  { icon: Smartphone, title: "Đổi máy không mất hồ sơ", text: "Đăng nhập trên máy mới chỉ cần mật khẩu. Quên mật khẩu thì dùng mã QR khôi phục đã in khi đăng ký." },
];

export default function HomePage() {
  const { status, user } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "ready" && user) router.replace(ROLE_HOME[user.role]);
    if (status === "locked" && user?.role === "PATIENT") router.replace("/recovery");
  }, [status, user, router]);

  // Phiên không còn hiệu lực (hoặc không chuyển trang) → hiện lại trang giới thiệu đã ẩn bởi script đầu trang (layout).
  useEffect(() => {
    if (status === "anonymous" || (status === "locked" && user?.role !== "PATIENT")) document.documentElement.removeAttribute("data-restoring");
  }, [status, user]);
  useEffect(() => () => document.documentElement.removeAttribute("data-restoring"), []);

  // Đã đăng nhập: đang chuyển vào cổng, không vẽ trang giới thiệu (tránh chớp trang chủ giữa hai trang).
  if ((status === "ready" && user) || (status === "locked" && user?.role === "PATIENT")) return <div className="min-h-dvh bg-background" />;

  return (
    <div className="landing min-h-dvh bg-background lg:flex lg:flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl shrink-0 items-center justify-between px-4 sm:px-6 lg:px-8">
        <Logo />
        <div className="flex items-center gap-3">
          <DemoRoleSwitcher placement="inline" />
          <Link href="/verify" className="inline-flex min-h-11 items-center px-2 text-base font-medium text-foreground hover:text-primary max-md:hidden">
            Kiểm chứng hồ sơ
          </Link>
          <Link href="/help" className="inline-flex min-h-11 items-center px-2 text-base font-medium text-foreground hover:text-primary">
            Trợ giúp
          </Link>
        </div>
      </header>

      {/* Laptop: vừa đúng một màn hình, không phải cuộn — nội dung căn giữa theo chiều dọc. */}
      <main id="main" className="mx-auto max-w-6xl px-4 pt-10 pb-20 sm:px-6 sm:pt-16 lg:flex lg:w-full lg:flex-1 lg:flex-col lg:justify-center lg:px-8 lg:pt-2 lg:pb-8">
        <section className="isolate grid items-center gap-12 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            <p className="mb-4 text-base text-primary">Liên thông giữa các bệnh viện</p>
            <h1 className="text-balance text-[30px] leading-[1.15] font-semibold tracking-[-0.015em] sm:text-4xl lg:text-[38px] xl:text-[40px]">
              {/* Laptop: ngắt dòng theo cụm nghĩa, không để "của / bạn," lửng giữa hai dòng. */}
              <span className="lg:block">Hồ sơ sức khỏe của bạn,</span> <span className="lg:block lg:whitespace-nowrap">đọc được ở mọi bệnh viện</span> bạn cho phép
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
          </div>
          <div className="relative min-w-0 lg:col-span-5 lg:pr-5">
            {/* Nền xanh nhạt sau sơ đồ: điểm nhấn màu duy nhất của trang, phần còn lại giữ yên lặng.
                Mép phải của nền thẳng hàng với dải tính năng bên dưới (sơ đồ lùi vào 20px), không lố ra ngoài lề trang. */}
            <div aria-hidden className="absolute -inset-y-5 -left-5 right-0 -z-10 rounded-[28px] bg-primary-soft/45 max-lg:hidden" />
            <HowItWorks />
          </div>
        </section>

        <section className="mt-16 grid gap-4 sm:grid-cols-2 lg:mt-10 lg:flex lg:flex-wrap lg:justify-between lg:gap-x-8 lg:gap-y-3 lg:rounded-2xl lg:border lg:bg-card lg:px-6 lg:py-4" aria-label="Tính năng">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border bg-card p-5 lg:flex lg:items-center lg:gap-3 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0">
              <f.icon className="size-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden />
              <h2 className="mt-3 font-medium lg:mt-0" title={f.text}>
                {f.title}
              </h2>
              {/* Laptop: chỉ một dòng tiêu đề để cả trang vừa một màn hình; chi tiết đã có ở sơ đồ bên phải. */}
              <p className="mt-1.5 text-pretty text-base leading-relaxed text-muted-foreground lg:hidden">{f.text}</p>
            </div>
          ))}
        </section>
      </main>
      {/* Điện thoại: lối vào Kiểm chứng, Trợ giúp & văn bản chính sách ở chân trang. Laptop có sẵn trên thanh đầu trang. */}
      <footer className="flex flex-wrap justify-center gap-x-6 px-4 pb-8 text-sm text-muted-foreground lg:hidden">
        {[{ href: "/verify", label: "Kiểm chứng hồ sơ" }, ...FOOTER_LINKS].map((l) => (
          <Link key={l.href} href={l.href} className="inline-flex min-h-11 items-center hover:text-primary hover:underline">
            {l.label}
          </Link>
        ))}
      </footer>
    </div>
  );
}
