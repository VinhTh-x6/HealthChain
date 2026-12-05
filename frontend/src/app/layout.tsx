import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Be_Vietnam_Pro } from "next/font/google";
import { Providers } from "@/components/Providers";
import { DemoRoleSwitcher } from "@/components/DemoRoleSwitcher";
import { TOKEN_KEY } from "@/lib/api/client";
import "./globals.css";

const beVietnam = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "HealthChain — Hồ sơ sức khỏe liên cơ sở", template: "%s · HealthChain" },
  description: "Quản lý và chia sẻ hồ sơ sức khỏe an toàn giữa các cơ sở y tế. Bạn làm chủ dữ liệu của mình.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f766e",
};

/**
 * Chạy trước khi trình duyệt vẽ trang: tab đang có phiên đăng nhập mà mở trang chủ thì ẩn trang giới thiệu,
 * chờ khôi phục phiên rồi chuyển vào cổng — không để trang giới thiệu chớp lên khi tải lại.
 */
const RESTORING_SCRIPT = `try{if(location.pathname==="/"&&sessionStorage.getItem(${JSON.stringify(TOKEN_KEY)}))document.documentElement.setAttribute("data-restoring","")}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="vi" className={beVietnam.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: RESTORING_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:shadow">
          Chuyển tới nội dung chính
        </a>
        <Providers>
          {children}
          <DemoRoleSwitcher />
        </Providers>
      </body>
    </html>
  );
}
