import type { LucideIcon } from "lucide-react";
import {
  Building2,
  FilePlus2,
  FolderHeart,
  HeartPulse,
  History,
  LayoutDashboard,
  ClipboardCheck,
  Search,
  Share2,
  Siren,
  Stethoscope,
  UserRound,
} from "lucide-react";
import type { UserRole } from "@/lib/api/types";

export interface NavItem {
  href: string;
  label: string;
  /** Nhãn ngắn cho thanh menu đáy (mobile). */
  short?: string;
  icon: LucideIcon;
  roles?: UserRole[];
  exact?: boolean;
}

export type Portal = "patient" | "doctor" | "admin";

export const NAV: Record<Portal, NavItem[]> = {
  patient: [
    { href: "/patient", label: "Hồ sơ của tôi", short: "Hồ sơ", icon: FolderHeart, exact: true },
    { href: "/patient/sharing", label: "Chia sẻ hồ sơ", short: "Chia sẻ", icon: Share2 },
    { href: "/patient/emergency", label: "Gói sinh tồn", short: "Cấp cứu", icon: HeartPulse },
    { href: "/patient/activity", label: "Ai đã xem hồ sơ", short: "Nhật ký", icon: History },
    { href: "/patient/account", label: "Tài khoản & khôi phục", short: "Tài khoản", icon: UserRound },
  ],
  doctor: [
    { href: "/doctor", label: "Hồ sơ được chia sẻ", icon: FolderHeart, exact: true },
    { href: "/doctor/patients", label: "Tìm bệnh nhân", icon: Search },
    { href: "/doctor/records/new", label: "Tạo hồ sơ mới", icon: FilePlus2 },
    { href: "/doctor/emergency", label: "Cấp cứu Break-Glass", icon: Siren },
  ],
  admin: [
    { href: "/admin", label: "Tổng quan", icon: LayoutDashboard, exact: true },
    { href: "/admin/facilities", label: "Cơ sở y tế", icon: Building2, roles: ["ADMIN"] },
    { href: "/admin/doctors", label: "Bác sĩ & chứng chỉ", icon: Stethoscope },
    { href: "/admin/audits", label: "Hậu kiểm cấp cứu", icon: ClipboardCheck },
  ],
};

export const PORTAL_TITLE: Record<Portal, string> = {
  patient: "Cổng Bệnh nhân",
  doctor: "Cổng Bác sĩ",
  admin: "Cổng Quản trị",
};

export function isActive(pathname: string, item: NavItem): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}
