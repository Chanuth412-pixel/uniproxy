import type { Metadata } from "next";
import { DashboardEmptyPage } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";

export const metadata: Metadata = { title: dashboardLinks.proxies.label };

export default function MyProxiesPage() {
  return (
    <DashboardEmptyPage section={dashboardLinks.proxies} description="Find your proxy plans and connection details." plain
      title="No active plans yet" action={{ href: dashboardLinks.buy.href, label: "Browse plans" }}>
      Your proxy plans and their connection details will appear here once they are provisioned.
    </DashboardEmptyPage>
  );
}
