import type { ReactNode } from "react";
import { FileSignature, LockKeyhole, ShieldCheck, UserCheck } from "lucide-react";

/**
 * Sơ đồ "hồ sơ đi qua những bước nào" cho trang giới thiệu — tĩnh, chỉ để minh họa luồng,
 * không gọi API. Mỗi bước kèm một mẩu minh họa nhỏ cho thấy điều xảy ra ở bước đó.
 */
const STEPS: { icon: typeof LockKeyhole; title: string; text: string; sample: ReactNode }[] = [
  {
    icon: FileSignature,
    title: "Bác sĩ lập hồ sơ",
    text: "Theo chuẩn chung, có chữ ký số của bác sĩ.",
    sample: (
      <Sample>
        <span className="font-medium text-foreground">Glucose lúc đói</span>
        <span className="tabular">6,8 mmol/L</span>
      </Sample>
    ),
  },
  {
    icon: LockKeyhole,
    title: "Khóa lại ngay trên máy",
    text: "Máy chủ chỉ giữ bản đã khóa, không đọc được.",
    sample: (
      <Sample>
        {/* Cùng dòng kết quả ở bước 1 nhưng bị làm mờ: người không có quyền chỉ thấy bản đã khóa. */}
        <span className="min-w-0 truncate blur-[3px] select-none" aria-hidden>
          <span className="font-medium text-foreground">Glucose lúc đói</span> 6,8 mmol/L
        </span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <LockKeyhole className="size-3.5" aria-hidden />
          Đã khóa
        </span>
      </Sample>
    ),
  },
  {
    icon: UserCheck,
    title: "Bạn quyết định ai được xem",
    text: "Có thời hạn, thu hồi lúc nào cũng được.",
    sample: (
      <Sample>
        <span className="min-w-0 truncate">
          <span className="font-medium text-foreground">Bác sĩ Bệnh viện B</span>
          {/* Cột hẹp (điện thoại, laptop 1024): bỏ loại hồ sơ để không bị cắt chữ. */}
          <span className="max-sm:hidden lg:max-xl:hidden"> · Xét nghiệm</span>
        </span>
        <span className="tabular shrink-0">7 ngày</span>
      </Sample>
    ),
  },
  {
    icon: ShieldCheck,
    title: "Ai cũng kiểm chứng được",
    text: "Quét mã QR là biết hồ sơ còn nguyên gốc.",
    sample: (
      <Sample tone="success">
        <span className="font-medium">Hồ sơ còn nguyên vẹn</span>
        <ShieldCheck className="size-4 shrink-0" aria-hidden />
      </Sample>
    ),
  },
];

function Sample({ children, tone }: { children: ReactNode; tone?: "success" }) {
  return (
    <div
      className={
        tone === "success"
          ? "mt-2 flex items-center justify-between gap-3 rounded-lg bg-success-soft px-3 py-1.5 text-sm text-success"
          : "mt-2 flex items-center justify-between gap-3 rounded-lg border bg-background px-3 py-1.5 text-sm text-muted-foreground"
      }
    >
      {children}
    </div>
  );
}

export function HowItWorks() {
  return (
    <figure aria-labelledby="how-h" className="rounded-2xl border bg-card p-5 shadow-[0_12px_32px_rgba(15,23,42,0.08)] sm:p-6">
      <figcaption id="how-h" className="text-lg font-semibold">
        Hồ sơ đi qua những bước nào
      </figcaption>
      <ol className="mt-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex gap-4 pb-4 last:pb-0">
            {i < STEPS.length - 1 ? (
              <span className="absolute top-11 bottom-1 left-[19px] w-px bg-border" aria-hidden />
            ) : null}
            <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
              <s.icon className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="font-medium">
                <span className="tabular mr-1.5 text-muted-foreground">{i + 1}.</span>
                {s.title}
              </p>
              {/* Màn laptop thấp (≤720px): bỏ dòng mô tả, giữ tiêu đề + minh họa để cả trang vừa một màn hình. */}
              <p className="mt-0.5 text-pretty text-sm leading-relaxed text-muted-foreground lg:[@media(max-height:720px)]:hidden">{s.text}</p>
              {s.sample}
            </div>
          </li>
        ))}
      </ol>
    </figure>
  );
}
