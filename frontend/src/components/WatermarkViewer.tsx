"use client";

import { useEffect, useState, type ReactNode } from "react";
import { stampNow } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Dynamic Watermark (SPEC §8): lớp chữ chéo lặp lại phủ toàn bộ nội dung bệnh án đang xem
 * `BS. <tên> | <mã CSYT> | <thời gian thực> | TX: <rút gọn>` — răn đe chụp màn hình / phát tán.
 * Lớp phủ không chặn thao tác và không thể chọn / sao chép.
 */
export function WatermarkViewer({
  viewerName,
  facilityCode,
  txRef,
  emergency = false,
  children,
  className,
}: {
  viewerName: string;
  facilityCode?: string | null;
  txRef?: string | null;
  emergency?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [now, setNow] = useState(() => stampNow());

  useEffect(() => {
    const t = setInterval(() => setNow(stampNow()), 1000);
    return () => clearInterval(t);
  }, []);

  const label = [viewerName, facilityCode ?? "", now, txRef ? `TX: ${txRef}` : ""].filter(Boolean).join(" | ");
  const tiles = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div
      className={cn("relative isolate overflow-hidden rounded-xl border bg-card", emergency && "border-destructive/50", className)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="relative z-0">{children}</div>
      <div aria-hidden className="watermark-layer absolute inset-0 z-10 overflow-hidden">
        <div className="absolute -inset-1/2 flex rotate-[-24deg] flex-wrap content-start gap-x-16 gap-y-14 p-8">
          {tiles.map((i) => (
            <span
              key={i}
              className={cn(
                "whitespace-nowrap font-mono text-caption font-semibold tracking-wide",
                emergency ? "text-destructive/10" : "text-slate-900/[0.06]",
              )}
            >
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
