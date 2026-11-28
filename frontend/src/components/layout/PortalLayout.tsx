"use client";

import type { ReactNode } from "react";
import type { UserRole } from "@/lib/api/types";
import { AppShell } from "@/components/layout/AppShell";
import { IdleLogout } from "@/components/layout/IdleLogout";
import type { Portal } from "@/components/layout/nav";
import { RequireRole } from "@/components/layout/RequireRole";

const PORTAL_ROLES: Record<Portal, readonly UserRole[]> = {
  patient: ["PATIENT"],
  doctor: ["DOCTOR"],
  admin: ["ADMIN", "FACILITY_ADMIN"],
};

export function PortalLayout({ portal, children }: { portal: Portal; children: ReactNode }) {
  return (
    <RequireRole roles={PORTAL_ROLES[portal]}>
      <AppShell portal={portal}>{children}</AppShell>
      <IdleLogout />
    </RequireRole>
  );
}
