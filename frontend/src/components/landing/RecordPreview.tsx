"use client";

import { QRCodeSVG } from "qrcode.react";
import { FlaskConical } from "lucide-react";
import { AnchorBadge } from "@/components/StatusBadge";
import { Badge } from "@/components/ui/badge";

/** Dữ liệu minh họa cho trang giới thiệu — tĩnh, không gọi API, không giải mã. */
const ROWS = [
  { name: "Glucose lúc đói", range: "3,9 – 6,4", value: "6,8", unit: "mmol/L", flag: { label: "Cao", tone: "warning" as const } },
  { name: "HbA1c", range: "4,0 – 6,0", value: "6,1", unit: "%", flag: { label: "Cao", tone: "warning" as const } },
  { name: "Cholesterol toàn phần", range: "< 5,2", value: "4,9", unit: "mmol/L", flag: { label: "Bình thường", tone: "success" as const } },
];

/** Ví dụ một phiếu xét nghiệm như bệnh nhân sẽ thấy trong ứng dụng. */
export function RecordPreview() {
  return (
    <figure aria-label="Ví dụ một phiếu xét nghiệm trong HealthChain" className="rounded-2xl border bg-card p-5 shadow-[0_8px_24px_rgba(15,23,42,0.06)] sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 gap-3">
          <FlaskConical className="mt-1 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0">
            <p className="text-lg font-semibold leading-snug">Xét nghiệm sinh hóa máu</p>
            <p className="text-sm text-muted-foreground">
              Bệnh viện A · <span className="tabular">14/11/2026 08:30</span>
            </p>
          </div>
        </div>
        <span className="hidden text-sm text-muted-foreground sm:block">Phiên bản 1</span>
      </div>

      <ul className="mt-5 divide-y rounded-xl border px-4">
        {ROWS.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium">{r.name}</p>
              <p className="text-sm text-muted-foreground">
                Tham chiếu <span className="tabular">{r.range}</span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="tabular font-semibold">
                {r.value} <span className="text-sm font-normal text-muted-foreground">{r.unit}</span>
              </span>
              <Badge variant={r.flag.tone} className="hidden sm:inline-flex">
                {r.flag.label}
              </Badge>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-5 flex items-center justify-between gap-4 border-t pt-5">
        <div className="min-w-0 space-y-2">
          <AnchorBadge status="ANCHORED" />
          <p className="text-pretty text-sm text-muted-foreground">Quét mã để kiểm chứng phiếu này là bản gốc, chưa bị chỉnh sửa</p>
        </div>
        <div className="shrink-0 rounded-lg border bg-white p-2">
          <QRCodeSVG value="https://healthchain.example/verify" size={76} level="M" marginSize={0} aria-hidden />
        </div>
      </div>
    </figure>
  );
}
