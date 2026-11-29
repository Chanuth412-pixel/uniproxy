import type { Metadata } from "next";
import Link from "next/link";
import { DashboardContent, DashboardEmptyState } from "../components/dashboard/dashboard-page";
import { dashboardLinks } from "../components/dashboard/navigation";
import { IconTile } from "../components/ui";

export const metadata: Metadata = { title: dashboardLinks.overview.label };

const shortcuts = [
  { ...dashboardLinks.buy, action: "Browse plans" },
  { ...dashboardLinks.proxies, action: "View plans" },
  { ...dashboardLinks.payments, action: "View payments" },
  { ...dashboardLinks.support, action: "Get help" },
];

function OverviewContent() {
  return (
    <>
      <nav className="dash-shortcuts" aria-label="Quick links">
        {shortcuts.map(({ href, label, icon, action }) => (
          <Link key={href} className="surface dash-shortcut" href={href}>
            <span>{label}</span>
            <strong><IconTile icon={icon} />{action}</strong>
          </Link>
        ))}
      </nav>

      <div className="dash-overview-grid">
        <section className="surface dash-overview-panel" aria-labelledby="dash-overview-plans">
          <h2 id="dash-overview-plans">My Plans</h2>
          <DashboardEmptyState icon="server" title="No plans yet" heading="h3"
            action={{ href: dashboardLinks.buy.href, label: "Browse Plans" }}>
            Compare Datacenter and IPv6 plans to find a package for your workload.
          </DashboardEmptyState>
        </section>
        <section className="surface dash-overview-panel dash-updates" aria-labelledby="dash-overview-updates">
          <h2 id="dash-overview-updates">Platform Updates</h2>
          <DashboardEmptyState icon="message" title="No updates yet" heading="h3">
            UniProxy announcements will appear here when they’re published.
          </DashboardEmptyState>
        </section>
      </div>
    </>
  );
}

export default function Dashboard() {
  return (
    <>
      <h1 className="sr-only">Dashboard</h1>
      <DashboardContent render={OverviewContent} />
    </>
  );
}
