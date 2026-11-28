import type { LucideIcon } from "lucide-react";
import {
  Archive,
  Building2,
  FolderHeart,
  HeartPulse,
  History,
  LayoutDashboard,
  ClipboardCheck,
  UsersRound,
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
    { href: "/patient/emergency", label: "Thẻ cấp cứu", short: "Cấp cứu", icon: HeartPulse },
    { href: "/patient/activity", label: "Nhật ký", short: "Nhật ký", icon: History },
    { href: "/patient/account", label: "Tài khoản", short: "Tài khoản", icon: UserRound },
  ],
  doctor: [
    { href: "/doctor", label: "Bàn làm việc", icon: LayoutDashboard, exact: true },
    { href: "/doctor/patients", label: "Bệnh nhân", icon: UsersRound },
    { href: "/doctor/emergency", label: "Cấp cứu", icon: Siren },
    { href: "/doctor/account", label: "Tài khoản", icon: UserRound },
  ],
  admin: [
    { href: "/admin", label: "Tổng quan", icon: LayoutDashboard, exact: true },
    { href: "/admin/facilities", label: "Cơ sở y tế", icon: Building2, roles: ["ADMIN"] },
    { href: "/admin/doctors", label: "Bác sĩ", icon: Stethoscope },
    { href: "/admin/audits", label: "Hậu kiểm cấp cứu", icon: ClipboardCheck, roles: ["FACILITY_ADMIN"] },
    { href: "/admin/audits", label: "Giám sát cấp cứu", icon: ClipboardCheck, roles: ["ADMIN"] },
    { href: "/admin/records", label: "Lưu trữ hồ sơ", icon: Archive, roles: ["FACILITY_ADMIN"] },
    { href: "/admin/account", label: "Tài khoản", icon: UserRound },
  ],
};

export const PORTAL_TITLE: Record<Portal, string> = {
  patient: "Cổng Bệnh nhân",
  doctor: "Cổng Bác sĩ",
  admin: "Cổng Sở Y tế",
};

/** Cổng quản trị dùng chung cho Sở Y tế và Quản lý bệnh viện — tiêu đề theo đúng vai trò. */
export function portalTitle(portal: Portal, role?: UserRole): string {
  if (portal === "admin" && role === "FACILITY_ADMIN") return "Cổng Quản lý bệnh viện";
  return PORTAL_TITLE[portal];
}

export function isActive(pathname: string, item: NavItem): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}
