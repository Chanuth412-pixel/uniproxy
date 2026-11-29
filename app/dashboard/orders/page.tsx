import type { Metadata } from "next";
import { DashboardEmptyPage } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";

export const metadata: Metadata = { title: dashboardLinks.orders.label };

export default function OrderHistoryPage() {
  return (
    <DashboardEmptyPage section={dashboardLinks.orders} description="Review your proxy orders and their status." panelTitle="Order history"
      title="No orders yet" action={{ href: dashboardLinks.buy.href, label: "Browse plans" }}>
      Orders will appear here after you place them.
    </DashboardEmptyPage>
  );
}
