import type { Metadata } from "next";
import { DashboardContent, DashboardEmptyState, DashboardHeading, type DashboardUser } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { ProxyPlanTable } from "../../components/dashboard/proxy-plans";
import { getDatabase } from "../../lib/db.server";
import { listCustomerProxyPlans } from "../../lib/fulfillment/dashboard.server";

export const metadata: Metadata = { title: dashboardLinks.proxies.label };

async function CustomerPlans({ user }: { user: DashboardUser }) {
  const plans = await listCustomerProxyPlans(getDatabase(), user);
  return (
    <section className="surface" aria-labelledby="proxy-plans">
      <h2 className="dash-record-heading" id="proxy-plans">Recent sandbox plans</h2>
      {plans.length ? <ProxyPlanTable plans={plans} /> : (
        <DashboardEmptyState icon={dashboardLinks.proxies.icon} title="No proxy plans yet" heading="h3"
          action={{ href: dashboardLinks.buy.href, label: "Browse plans" }}>
          Paid sandbox orders appear here when queued for simulation.
        </DashboardEmptyState>
      )}
    </section>
  );
}

export default function MyProxiesPage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.proxies.label} description="Track fulfillment and download your sandbox credentials." />
      <DashboardContent render={(user) => <CustomerPlans user={user} />} />
    </>
  );
}
