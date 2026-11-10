import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Flame,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { AnchorStatus, ConsentStatus, EmergencyStatus, IntegrityStatus } from "@/lib/api/types";
import { categoryKeysOf, categoryLabel } from "@/lib/format";

type Variant = "success" | "warning" | "destructive" | "info" | "secondary" | "outline" | "default";

function IconBadge({ icon: Icon, label, variant, title }: { icon: LucideIcon; label: string; variant: Variant; title?: string }) {
  return (
    <Badge variant={variant} title={title}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </Badge>
  );
}

/** Trạng thái lưu trữ hồ sơ — ngôn ngữ thân thiện, không thuật ngữ kỹ thuật. */
export function AnchorBadge({ status }: { status: AnchorStatus }) {
  switch (status) {
    case "ANCHORED":
      return <IconBadge icon={ShieldCheck} label="Đã bảo vệ chống sửa đổi" variant="success" />;
    case "PENDING_ANCHOR":
      return <IconBadge icon={Clock} label="Đang đóng dấu bảo vệ" variant="warning" />;
    case "FAILED":
      return <IconBadge icon={AlertTriangle} label="Chưa đóng dấu được" variant="destructive" />;
    case "SHREDDED":
      return <IconBadge icon={Trash2} label="Đã tiêu hủy" variant="secondary" />;
  }
}

export type IntegrityView = IntegrityStatus | "TAMPERED" | "CHECKING";

/** Kết quả kiểm chứng toàn vẹn (máy chủ + băm lại trên thiết bị). */
export function IntegrityBadge({ status, large = false }: { status: IntegrityView; large?: boolean }) {
  const cls = large ? "px-3 py-1.5 text-sm [&_svg]:size-4" : "";
  const map: Record<IntegrityView, { icon: LucideIcon; label: string; variant: Variant }> = {
    VALID: { icon: ShieldCheck, label: "Toàn vẹn — khớp dấu Blockchain", variant: "success" },
    PENDING_ANCHOR: { icon: Clock, label: "Đang chờ đóng dấu", variant: "warning" },
    HASH_MISMATCH: { icon: ShieldAlert, label: "Cảnh báo: dữ liệu bị sửa đổi", variant: "destructive" },
    TAMPERED: { icon: ShieldAlert, label: "Cảnh báo: dữ liệu bị sửa đổi", variant: "destructive" },
    FAILED: { icon: AlertTriangle, label: "Chưa xác minh được", variant: "warning" },
    SHREDDED: { icon: Trash2, label: "Hồ sơ đã tiêu hủy", variant: "secondary" },
    CHECKING: { icon: Clock, label: "Đang kiểm chứng…", variant: "info" },
  };
  const m = map[status];
  return (
    <Badge variant={m.variant} className={cls} role="status">
      <m.icon className="size-3.5" aria-hidden />
      {m.label}
    </Badge>
  );
}

export function ConsentStatusBadge({ status }: { status: ConsentStatus }) {
  switch (status) {
    case "ACTIVE":
      return <IconBadge icon={CheckCircle2} label="Đang hiệu lực" variant="success" />;
    case "PENDING":
      return <IconBadge icon={Clock} label="Đang kích hoạt" variant="warning" />;
    case "EXPIRED":
      return <IconBadge icon={Clock} label="Đã hết hạn" variant="secondary" />;
    case "REVOKED":
      return <IconBadge icon={Ban} label="Đã thu hồi" variant="secondary" />;
    case "FAILED":
      return <IconBadge icon={XCircle} label="Lỗi kích hoạt" variant="destructive" />;
  }
}

export function EmergencyStatusBadge({ status }: { status: EmergencyStatus }) {
  switch (status) {
    case "PENDING":
      return <IconBadge icon={Siren} label="Chờ bác sĩ thứ 2 xác nhận" variant="warning" />;
    case "APPROVED":
      return <IconBadge icon={Flame} label="Đang mở cấp cứu" variant="destructive" />;
    case "EXPIRED":
      return <IconBadge icon={Clock} label="Đã hết hạn" variant="secondary" />;
  }
}

export function CategoryBadges({ mask }: { mask: number }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {categoryKeysOf(mask).map((k) => (
        <Badge key={k} variant={k === "EMERGENCY_SUMMARY" ? "destructive" : "info"}>
          {categoryLabel(k)}
        </Badge>
      ))}
    </span>
  );
}
