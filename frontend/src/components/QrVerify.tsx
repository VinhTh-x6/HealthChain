import Link from "next/link";
import { ArrowLeftRight, Building2, CalendarClock, ShieldAlert, ShieldCheck, Stethoscope } from "lucide-react";
import { IntegrityBadge, CategoryBadges, type IntegrityView } from "@/components/StatusBadge";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Card, CardContent } from "@/components/ui/card";
import type { Verification } from "@/lib/api/types";
import { formatDateTime, shortHash } from "@/lib/format";
import { cn } from "@/lib/utils";

const HEADLINE: Record<IntegrityView, { title: string; text: string }> = {
  VALID: { title: "Hồ sơ xác thực", text: "Nội dung trùng khớp với dấu xác thực đã đóng trên Blockchain và chữ ký số của bác sĩ." },
  PENDING_ANCHOR: { title: "Đang đóng dấu bảo vệ", text: "Hồ sơ vừa được tạo, hệ thống đang đóng dấu chống sửa đổi. Vui lòng kiểm tra lại sau ít phút." },
  HASH_MISMATCH: { title: "Cảnh báo: hồ sơ đã bị sửa đổi", text: "Nội dung hiện tại KHÔNG khớp với dấu xác thực gốc. Không sử dụng hồ sơ này cho chẩn đoán." },
  TAMPERED: { title: "Cảnh báo: hồ sơ đã bị sửa đổi", text: "Nội dung hiện tại KHÔNG khớp với dấu xác thực gốc. Không sử dụng hồ sơ này cho chẩn đoán." },
  FAILED: { title: "Chưa xác minh được", text: "Hồ sơ chưa được đóng dấu thành công. Hệ thống sẽ tự thử lại." },
  SHREDDED: { title: "Hồ sơ đã tiêu hủy", text: "Chủ hồ sơ đã yêu cầu tiêu hủy hợp pháp; nội dung không còn tồn tại." },
  CHECKING: { title: "Đang kiểm chứng…", text: "" },
};

/** Kết quả kiểm chứng công khai (`/verify/[recordId]`) và trong trang chi tiết hồ sơ. */
export function QrVerify({ verification, override, recordHref }: { verification: Verification; override?: IntegrityView; recordHref?: (id: string) => string }) {
  const status: IntegrityView = override ?? verification.integrity;
  const ok = status === "VALID";
  const bad = status === "HASH_MISMATCH" || status === "TAMPERED";
  const head = HEADLINE[status];
  const t = verification.technical;
  return (
    <div className="space-y-4">
      <Card className={cn(ok && "border-success/40", bad && "border-destructive/50 bg-destructive-soft/30")}>
        <CardContent className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
          <span
            className={cn(
              "flex size-16 shrink-0 items-center justify-center rounded-full",
              ok ? "bg-success-soft text-success" : bad ? "bg-destructive-soft text-destructive" : "bg-warning-soft text-warning",
            )}
          >
            {bad ? <ShieldAlert className="size-8" aria-hidden /> : <ShieldCheck className="size-8" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-xl font-semibold">{head.title}</h2>
            <p className="text-pretty text-muted-foreground">{head.text}</p>
          </div>
          <IntegrityBadge status={status} large />
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-start gap-3">
              <Stethoscope className="mt-0.5 size-5 text-primary" aria-hidden />
              <div>
                <dt className="text-sm text-muted-foreground">Bác sĩ phát hành</dt>
                <dd className="font-semibold">{verification.issuer.doctorName}</dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Building2 className="mt-0.5 size-5 text-primary" aria-hidden />
              <div>
                <dt className="text-sm text-muted-foreground">Cơ sở y tế</dt>
                <dd className="font-semibold">
                  {verification.issuer.facilityName} <span className="text-muted-foreground">({verification.issuer.facilityCode})</span>
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <CalendarClock className="mt-0.5 size-5 text-primary" aria-hidden />
              <div>
                <dt className="text-sm text-muted-foreground">Ngày tạo</dt>
                <dd className="font-semibold">{formatDateTime(verification.createdAt)}</dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ArrowLeftRight className="mt-0.5 size-5 text-primary" aria-hidden />
              <div>
                <dt className="text-sm text-muted-foreground">Phiên bản</dt>
                <dd className="font-semibold">
                  Bản {verification.version}
                  {verification.previousRecordId && recordHref ? (
                    <Link className="ml-2 text-sm font-medium text-primary underline-offset-4 hover:underline" href={recordHref(verification.previousRecordId)}>
                      Xem bản trước
                    </Link>
                  ) : null}
                  {verification.nextRecordId && recordHref ? (
                    <Link className="ml-2 text-sm font-medium text-primary underline-offset-4 hover:underline" href={recordHref(verification.nextRecordId)}>
                      Có bản đính chính mới hơn
                    </Link>
                  ) : null}
                </dd>
              </div>
            </div>
            <div className="sm:col-span-2">
              <dt className="mb-1 text-sm text-muted-foreground">Danh mục</dt>
              <dd>
                <CategoryBadges mask={verification.categoryBitmask} />
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <TechnicalDetails
        rows={[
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
          ...(t.shreddedOnChain ? [{ label: "Giao dịch tiêu hủy", value: t.shredTxHash ?? "—", copy: t.shredTxHash }] : []),
          { label: "Kiểm chứng lúc", value: formatDateTime(verification.verifiedAt) },
        ]}
      />
    </div>
  );
}
