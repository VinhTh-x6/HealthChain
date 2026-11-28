import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LockOpen,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { AnchorStatus, EmergencyReviewStatus, IntegrityStatus } from "@/lib/api/types";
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
      return <IconBadge icon={ShieldCheck} label="Đã xác thực" variant="success" />;
    case "PENDING_ANCHOR":
      return <IconBadge icon={Clock} label="Đang chờ xác thực" variant="warning" />;
    case "FAILED":
      return <IconBadge icon={AlertTriangle} label="Chưa xác thực được" variant="destructive" />;
    case "SHREDDED":
      return <IconBadge icon={Trash2} label="Đã hủy" variant="secondary" />;
  }
}

export type IntegrityView = IntegrityStatus | "TAMPERED" | "CHECKING";

/** Kết quả kiểm chứng toàn vẹn (máy chủ + băm lại trên thiết bị). */
export function IntegrityBadge({ status, large = false }: { status: IntegrityView; large?: boolean }) {
  const cls = large ? "px-3 py-1.5 text-sm [&_svg]:size-4" : "";
  const map: Record<IntegrityView, { icon: LucideIcon; label: string; variant: Variant }> = {
    VALID: { icon: ShieldCheck, label: "Đã xác thực", variant: "success" },
    PENDING_ANCHOR: { icon: Clock, label: "Đang chờ xác thực", variant: "warning" },
    HASH_MISMATCH: { icon: ShieldAlert, label: "Cảnh báo: dữ liệu bị sửa đổi", variant: "destructive" },
    TAMPERED: { icon: ShieldAlert, label: "Cảnh báo: dữ liệu bị sửa đổi", variant: "destructive" },
    FAILED: { icon: AlertTriangle, label: "Chưa xác minh được", variant: "warning" },
    SHREDDED: { icon: Trash2, label: "Hồ sơ đã hủy", variant: "secondary" },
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

/** Quyền xem Gói sinh tồn của một ca cấp cứu: đang mở (2 giờ) hay đã đóng. */
export function EmergencyAccessBadge({ active }: { active: boolean }) {
  return active ? (
    <IconBadge icon={LockOpen} label="Đang mở" variant="destructive" />
  ) : (
    <IconBadge icon={Clock} label="Đã đóng" variant="secondary" />
  );
}

/** Xác nhận sau của bác sĩ trực lãnh đạo. */
export function EmergencyReviewBadge({ status }: { status: EmergencyReviewStatus }) {
  switch (status) {
    case "PENDING":
      return <IconBadge icon={Siren} label="Chờ xác nhận" variant="warning" />;
    case "CONFIRMED":
      return <IconBadge icon={CheckCircle2} label="Đã xác nhận" variant="success" />;
    case "REJECTED":
      return <IconBadge icon={XCircle} label="Không xác nhận" variant="destructive" />;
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
