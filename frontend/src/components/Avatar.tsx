import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Bộ màu nền/chữ cho avatar chữ cái — tương phản ≥ 4.5:1, chọn ổn định theo tên. */
const TINTS = [
  "bg-[#CCFBF1] text-[#115E59]",
  "bg-[#E0F2FE] text-[#0369A1]",
  "bg-[#FCE7F3] text-[#9D174D]",
  "bg-[#FEF3C7] text-[#92400E]",
  "bg-[#EDE9FE] text-[#5B21B6]",
  "bg-[#DCFCE7] text-[#166534]",
] as const;

function tintOf(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length]!;
}

const SIZES = {
  sm: "size-8 text-caption",
  md: "size-9 text-caption",
  lg: "size-11 text-sm",
  xl: "size-12 text-base",
} as const;

export function Avatar({
  name,
  seed,
  size = "md",
  className,
  ring = false,
}: {
  name: string;
  /** Khóa chọn màu (mặc định: tên). Dùng id để cùng một người luôn cùng màu. */
  seed?: string;
  size?: keyof typeof SIZES;
  className?: string;
  /** Viền trắng — dùng khi xếp chồng nhiều avatar. */
  ring?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
        SIZES[size],
        tintOf(seed ?? name),
        ring && "border-2 border-card",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
