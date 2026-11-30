import { DashboardEmptyState } from "../../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../../components/dashboard/navigation";

export default function OrderNotFound() {
  return (
    <section className="surface">
      <DashboardEmptyState icon="receipt" title="Order unavailable"
        action={{ href: dashboardLinks.orders.href, label: "Back to orders" }}>
        We couldn’t find that order in your order history.
      </DashboardEmptyState>
    </section>
  );
}
