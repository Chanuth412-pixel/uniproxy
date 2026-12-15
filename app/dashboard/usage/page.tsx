import type { Metadata } from "next";
import { DashboardContent, DashboardEmptyState, DashboardHeading, type DashboardUser } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { ProxyPlanTable } from "../../components/dashboard/proxy-plans";
import { getDatabase } from "../../lib/db.server";
import { listCustomerProxyPlans } from "../../lib/fulfillment/dashboard.server";

export const metadata: Metadata = { title: dashboardLinks.usage.label };

async function PlanAllowances({ user }: { user: DashboardUser }) {
  const plans = await listCustomerProxyPlans(getDatabase(), user);
  return (
    <section className="surface" aria-labelledby="plan-allowances">
      <h2 className="dash-record-heading" id="plan-allowances">Traffic allowances</h2>
      {plans.length ? <ProxyPlanTable plans={plans} showAllowance /> : (
        <DashboardEmptyState icon={dashboardLinks.usage.icon} title="No sandbox plans yet" heading="h3"
          action={{ href: dashboardLinks.proxies.href, label: "View proxy plans" }}>
          Plan allowances appear here after sandbox payment settles.
        </DashboardEmptyState>
      )}
    </section>
  );
}

export default function UsagePage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.usage.label} description="Sandbox plans have traffic allowances. Usage measurements require live service." />
      <DashboardContent render={(user) => <PlanAllowances user={user} />} />
    </>
  );
}
