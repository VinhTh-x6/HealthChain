import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PortalLayout } from "@/components/layout/PortalLayout";

export const metadata: Metadata = { title: "Cổng Bệnh nhân" };

export default function Layout({ children }: { children: ReactNode }) {
  return <PortalLayout portal="patient">{children}</PortalLayout>;
}
