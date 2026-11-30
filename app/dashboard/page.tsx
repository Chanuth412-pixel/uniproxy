import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DashboardContent, DashboardEmptyState, DashboardLoadingStatus, type DashboardUser } from "../components/dashboard/dashboard-page";
import { dashboardLinks } from "../components/dashboard/navigation";
import { OrderTable } from "../components/dashboard/orders";
import { IconTile } from "../components/ui";
import { getDatabase } from "../lib/db.server";
import { listCustomerOrders } from "../lib/orders/order-store";

export const metadata: Metadata = { title: dashboardLinks.overview.label };

const shortcuts = [
  { ...dashboardLinks.buy, action: "Browse plans" },
  { ...dashboardLinks.proxies, action: "View plans" },
  { ...dashboardLinks.payments, action: "View payments" },
  { ...dashboardLinks.support, action: "Get help" },
];

async function RecentOrders({ customerId }: { customerId: string }) {
  const orders = await listCustomerOrders(getDatabase(), customerId, 3);
  if (!orders.length) return null;

  return (
    <section className="surface dash-recent-orders" aria-labelledby="recent-orders-heading">
      <div className="dash-record-heading dash-order-section-heading">
        <h2 id="recent-orders-heading">Recent orders</h2>
        <Link className="dash-order-link" href={dashboardLinks.orders.href}>View all orders</Link>
      </div>
      <OrderTable orders={orders} label="Recent orders" />
    </section>
  );
}

function OverviewContent(user: DashboardUser) {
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
      <Suspense fallback={<DashboardLoadingStatus>Loading recent orders…</DashboardLoadingStatus>}>
        <RecentOrders customerId={user.id} />
      </Suspense>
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
