import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DashboardContent, DashboardEmptyState, DashboardLoadingStatus, type DashboardUser } from "../components/dashboard/dashboard-page";
import { dashboardLinks } from "../components/dashboard/navigation";
import { OrderTable } from "../components/dashboard/orders";
import { ProxyPlanTable } from "../components/dashboard/proxy-plans";
import { IconTile } from "../components/ui";
import { getDatabase } from "../lib/db.server";
import { listCustomerOrders } from "../lib/orders/order-store";
import { listCustomerProxyPlans } from "../lib/fulfillment/dashboard.server";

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

      <Suspense fallback={<DashboardLoadingStatus>Loading proxy plans…</DashboardLoadingStatus>}>
        <RecentPlans user={user} />
      </Suspense>
      <Suspense fallback={<DashboardLoadingStatus>Loading recent orders…</DashboardLoadingStatus>}>
        <RecentOrders customerId={user.id} />
      </Suspense>
    </>
  );
}

async function RecentPlans({ user }: { user: DashboardUser }) {
  const plans = await listCustomerProxyPlans(getDatabase(), user);
  return (
    <section className="surface dash-recent-orders" aria-labelledby="dash-overview-plans">
      <div className="dash-record-heading dash-order-section-heading">
        <h2 id="dash-overview-plans">My Plans</h2>
        {plans.length > 0 && <Link className="dash-order-link" href={dashboardLinks.proxies.href}>View all plans</Link>}
      </div>
      {plans.length ? <ProxyPlanTable plans={plans.slice(0, 3)} /> : (
        <DashboardEmptyState icon="server" title="No plans yet" heading="h3"
          action={{ href: dashboardLinks.buy.href, label: "Browse Plans" }}>
          Compare Datacenter and IPv6 plans.
        </DashboardEmptyState>
      )}
    </section>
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
