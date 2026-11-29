import type { Metadata } from "next";
import { DashboardEmptyPage } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";

export const metadata: Metadata = { title: dashboardLinks.usage.label };

export default function UsagePage() {
  return (
    <DashboardEmptyPage section={dashboardLinks.usage} description="Review traffic and requests for your proxy plans." panelTitle="Plan activity"
      title="No usage data yet" action={{ href: dashboardLinks.proxies.href, label: "View active plans" }}>
      Usage appears here once a proxy plan reports traffic or requests.
    </DashboardEmptyPage>
  );
}
