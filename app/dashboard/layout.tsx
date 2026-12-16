import type { Metadata } from "next";
import localFont from "next/font/local";
import { Suspense, type ReactNode } from "react";
import { DashboardAccountMenu, DashboardShell } from "../components/dashboard/dashboard-shell";
import { requireUser } from "../lib/auth/authorization.server";
import "../components/dashboard/dashboard.css";

export const metadata: Metadata = {
  title: { default: "Buyer Dashboard | UniProxy", template: "%s | UniProxy Dashboard" },
  robots: { index: false, follow: false },
};

const plexSans = localFont({
  src: [
    { path: "../fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-dash-sans",
  display: "swap",
});

const plexMono = localFont({
  src: [
    { path: "../fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-dash-mono",
  display: "swap",
});

async function DashboardAccount() {
  const user = await requireUser("/dashboard");
  return <DashboardAccountMenu email={user.email} isAdmin={user.role === "ADMIN"} />;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const account = (
    <Suspense fallback={<span className="dash-account-pending" role="status">Checking account…</span>}>
      <DashboardAccount />
    </Suspense>
  );

  return <DashboardShell className={`${plexSans.variable} ${plexMono.variable}`} account={account}>{children}</DashboardShell>;
}
