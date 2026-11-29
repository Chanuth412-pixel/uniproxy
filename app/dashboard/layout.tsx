import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { DashboardLoadingStatus } from "../components/dashboard/dashboard-page";
import { DashboardAccountMenu, DashboardShell } from "../components/dashboard/dashboard-shell";
import { requireUser } from "../lib/auth/authorization.server";
import "../components/dashboard/dashboard.css";

export const metadata: Metadata = {
  title: { default: "Buyer Dashboard | UniProxy", template: "%s | UniProxy Dashboard" },
  robots: { index: false, follow: false },
};

async function DashboardAccount() {
  const user = await requireUser("/dashboard");
  return <DashboardAccountMenu email={user.email} isAdmin={user.role === "ADMIN"} />;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const account = (
    <Suspense fallback={<DashboardLoadingStatus>Checking account…</DashboardLoadingStatus>}>
      <DashboardAccount />
    </Suspense>
  );

  return <DashboardShell account={account}>{children}</DashboardShell>;
}
