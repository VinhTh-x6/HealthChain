import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Clock, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import type { IntegrityView } from "@/components/StatusBadge";
import { TechnicalDetails, type TechRow } from "@/components/TechnicalDetails";
import type { Verification } from "@/lib/api/types";
import { categoryLabelsOf, doctorName, formatDate, formatDateTime, shortHash } from "@/lib/format";
import { cn } from "@/lib/utils";

type Tone = "ok" | "warn" | "bad" | "muted";
const TONE: Record<Tone, { box: string; icon: string; title: string; text: string }> = {
  ok: { box: "border-[#BBF7D0] bg-[#F0FDF4]", icon: "bg-[#DCFCE7] text-[#15803D]", title: "text-[#14532D]", text: "text-[#166534]" },
  warn: { box: "border-[#FDE68A] bg-[#FFFBEB]", icon: "bg-[#FEF3C7] text-[#B45309]", title: "text-[#78350F]", text: "text-[#92400E]" },
  bad: { box: "border-[#FECACA] bg-[#FEF2F2]", icon: "bg-[#FEE2E2] text-[#B91C1C]", title: "text-[#7F1D1D]", text: "text-[#991B1B]" },
  muted: { box: "border-border bg-muted", icon: "bg-border text-[#475569]", title: "text-foreground", text: "text-muted-foreground" },
};

const HEADLINE: Record<IntegrityView, { title: string; text: string; tone: Tone; icon: LucideIcon }> = {
  VALID: { title: "Hồ sơ hợp lệ", text: "Nội dung trùng khớp với bản bác sĩ đã ký xác nhận tại cơ sở khám, chữa bệnh, chưa bị chỉnh sửa.", tone: "ok", icon: ShieldCheck },
  PENDING_ANCHOR: { title: "Hồ sơ đang chờ xác thực", text: "Hồ sơ vừa được tạo. Việc xác thực thường mất khoảng 1 phút, vui lòng kiểm tra lại sau.", tone: "warn", icon: Clock },
  HASH_MISMATCH: {
    title: "Hồ sơ này đã bị thay đổi",
    text: "Nội dung không khớp với bản bác sĩ đã ký. Không dùng hồ sơ này để chẩn đoán, cấp phát thuốc hay thanh toán bảo hiểm.",
    tone: "bad",
    icon: ShieldAlert,
  },
  TAMPERED: {
    title: "Hồ sơ này đã bị thay đổi",
    text: "Nội dung không khớp với bản bác sĩ đã ký. Không dùng hồ sơ này để chẩn đoán, cấp phát thuốc hay thanh toán bảo hiểm.",
    tone: "bad",
    icon: ShieldAlert,
  },
  FAILED: { title: "Chưa xác thực được", text: "Hệ thống chưa ghi nhận được hồ sơ này và đang tự thử lại. Vui lòng kiểm tra lại sau.", tone: "warn", icon: Clock },
  SHREDDED: { title: "Hồ sơ đã được hủy", text: "Cơ sở lưu trữ đã hủy hồ sơ theo căn cứ hợp pháp. Nội dung không còn đọc được.", tone: "muted", icon: Trash2 },
  CHECKING: { title: "Đang kiểm chứng…", text: "Đang đối chiếu hồ sơ với bản đã ký.", tone: "muted", icon: Clock },
};

/** Các dòng kỹ thuật (Merkle, TxHash, chữ ký…) — chỉ hiện trong mục mở rộng "Xem chi tiết kiểm chứng kỹ thuật". */
export function verificationRows(verification: Verification): TechRow[] {
  const t = verification.technical;
  return [
    { label: "Mã hồ sơ", value: shortHash(verification.recordId, 10, 8), copy: verification.recordId },
    { label: "Dấu vân tay (SHA-256)", value: t.dataHash, copy: t.dataHash },
    { label: "Chữ ký số bác sĩ", value: t.signatureValid ? "Hợp lệ" : "Không hợp lệ", ok: t.signatureValid },
    { label: "Ví bác sĩ", value: verification.issuer.doctorWallet ?? "—", copy: verification.issuer.doctorWallet },
    { label: "Merkle Root", value: t.merkleRoot ?? "—", copy: t.merkleRoot },
    { label: "Merkle Proof", value: t.merkleProof?.length ? `${t.merkleProof.length} nút · ${t.proofValid ? "hợp lệ" : "không hợp lệ"}` : "—", ok: t.merkleProof?.length ? t.proofValid : null },
    { label: "Giá trị trên chuỗi", value: t.onChainHash ?? "—", copy: t.onChainHash },
    { label: "Giao dịch (TxHash)", value: t.txHash ?? "—", copy: t.txHash },
    { label: "Khối", value: t.blockNumber ?? "—" },
    { label: "Thời điểm neo", value: formatDateTime(t.anchoredAt) },
    ...(t.shreddedOnChain ? [{ label: "Giao dịch hủy hồ sơ", value: t.shredTxHash ?? "—", copy: t.shredTxHash }] : []),
    { label: "Kiểm chứng lúc", value: formatDateTime(verification.verifiedAt) },
  ];
}

/**
 * Khung kết luận kiểm chứng (hợp lệ / đã bị sửa / đang chờ…). `compact` = khung nhỏ căn trái, dùng ở cột phải
 * trang hồ sơ của bác sĩ (thông tin phát hành đã có ở đầu trang nên không lặp lại).
 */
export function VerifyHeadline({
  verification,
  override,
  recordHref,
  onRetry,
  retrying = false,
  titleAs: Title = "h2",
  compact = false,
}: {
  verification: Verification;
  override?: IntegrityView;
  recordHref?: (id: string) => string;
  onRetry?: () => void;
  retrying?: boolean;
  titleAs?: "h1" | "h2" | "h3";
  compact?: boolean;
}) {
  const status: IntegrityView = override ?? verification.integrity;
  const bad = status === "HASH_MISMATCH" || status === "TAMPERED";
  // Bản hợp lệ nhưng đã có bản đính chính → nhắc dùng bản mới nhất.
  const superseded = status === "VALID" && !!verification.nextRecordId;
  const head = superseded
    ? {
        title: "Đã có bản đính chính mới hơn",
        text: "Bản này hợp lệ nhưng bác sĩ đã ký một bản đính chính sau đó. Vui lòng dùng bản mới nhất.",
        tone: "warn" as Tone,
        icon: RefreshCw,
      }
    : HEADLINE[status];
  const t = TONE[head.tone];
  const cta = superseded && recordHref ? (
    <Link
      href={recordHref(verification.nextRecordId!)}
      className={cn(
        "inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-base font-semibold text-primary-foreground hover:bg-primary/90",
        compact ? "mt-3 w-full" : "mt-4",
      )}
    >
      Kiểm chứng bản mới nhất
    </Link>
  ) : (status === "PENDING_ANCHOR" || status === "FAILED") && onRetry ? (
    <button
      type="button"
      onClick={onRetry}
      disabled={retrying}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60",
        compact ? "mt-3 w-full" : "mt-4",
      )}
    >
      <RefreshCw className={cn("size-4", retrying && "animate-spin")} aria-hidden /> Kiểm tra lại
    </button>
  ) : null;

  if (compact) {
    return (
      <section role={bad ? "alert" : "status"} className={cn("rounded-2xl border p-4", t.box)}>
        <div className="flex items-start gap-3">
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", t.icon)}>
            <head.icon className="size-5" strokeWidth={1.75} aria-hidden />
          </span>
          <div className="min-w-0">
            <Title className={cn("text-base font-semibold", t.title)}>{head.title}</Title>
            <p className={cn("mt-0.5 text-caption leading-snug", t.text)}>{head.text}</p>
          </div>
        </div>
        {cta}
      </section>
    );
  }

  return (
    <section role={bad ? "alert" : "status"} className={cn("rounded-2xl border p-5 text-center", t.box)}>
      <span className={cn("mx-auto flex size-14 items-center justify-center rounded-full", t.icon)}>
        <head.icon className="size-7" strokeWidth={1.75} aria-hidden />
      </span>
      <Title className={cn("mt-3 text-xl font-bold", t.title)}>{head.title}</Title>
      <p className={cn("mt-1 text-base", t.text)}>{head.text}</p>
      {cta}
    </section>
  );
}

/**
 * Kết quả kiểm chứng: trang công khai `/verify/[recordId]` (titleAs="h1") và trong trang hồ sơ của bác sĩ.
 * Chỉ hiển thị thông tin phát hành, không bao giờ có nội dung bệnh án.
 */
export function QrVerify({
  verification,
  override,
  recordHref,
  onRetry,
  retrying = false,
  titleAs: Title = "h2",
}: {
  verification: Verification;
  override?: IntegrityView;
  recordHref?: (id: string) => string;
  onRetry?: () => void;
  retrying?: boolean;
  titleAs?: "h1" | "h2";
}) {
  const status: IntegrityView = override ?? verification.integrity;
  const cats = categoryLabelsOf(verification.categoryBitmask);
  const facts: Array<[string, string]> = [
    ["Loại hồ sơ", cats.length ? cats.join(", ") : "—"],
    ["Cơ sở khám, chữa bệnh", verification.issuer.facilityName],
    ["Người ký", doctorName(verification.issuer.doctorName)],
    ["Ngày ký", formatDate(verification.createdAt)],
    ["Bản số", status === "SHREDDED" ? "—" : `${verification.version}${verification.nextRecordId ? " (đã có bản mới hơn)" : verification.previousRecordId ? " (bản đính chính)" : ""}`],
  ];

  return (
    <div className="space-y-4">
      <VerifyHeadline verification={verification} override={override} recordHref={recordHref} onRetry={onRetry} retrying={retrying} titleAs={Title} />

      <div>
        <h2 className="mb-2 text-base font-semibold">Thông tin hồ sơ</h2>
        <dl className="rounded-2xl border bg-card px-4">
          {facts.map(([k, v], i) => (
            <div key={k} className={cn("flex justify-between gap-4 py-3 text-sm", i > 0 && "border-t border-muted")}>
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {verification.previousRecordId && recordHref ? (
          <Link href={recordHref(verification.previousRecordId)} className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
            Xem bản trước
          </Link>
        ) : null}
      </div>

      <TechnicalDetails rows={verificationRows(verification)} />
    </div>
  );
}
