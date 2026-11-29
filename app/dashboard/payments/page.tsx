import type { Metadata } from "next";
import { DashboardEmptyPage } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";

export const metadata: Metadata = { title: dashboardLinks.payments.label };

export default function PaymentHistoryPage() {
  return (
    <DashboardEmptyPage section={dashboardLinks.payments} description="Review payments for your UniProxy orders." panelTitle="Payment history"
      title="No invoices yet" action={{ href: dashboardLinks.orders.href, label: "View order history" }}>
      Payment records for completed purchases will appear here.
    </DashboardEmptyPage>
  );
}
