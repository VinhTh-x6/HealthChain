import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PortalLayout } from "@/components/layout/PortalLayout";

export const metadata: Metadata = { title: "Cổng Quản trị" };

export default function Layout({ children }: { children: ReactNode }) {
  return <PortalLayout portal="admin">{children}</PortalLayout>;
}
