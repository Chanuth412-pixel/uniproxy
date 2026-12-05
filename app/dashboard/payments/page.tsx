import type { Metadata } from "next";
import { DashboardContent, DashboardEmptyState, DashboardHeading, type DashboardUser } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { PaymentTable } from "../../components/dashboard/payment-table";
import { getDatabase } from "../../lib/db.server";
import { listCustomerSandboxOrderPayments } from "../../lib/payments/payment-store.server";

export const metadata: Metadata = { title: dashboardLinks.payments.label };

async function PaymentHistory({ customer }: { customer: DashboardUser }) {
  const payments = customer.role === "CUSTOMER" ? await listCustomerSandboxOrderPayments(getDatabase(), customer) : [];

  return (
    <section className="surface" aria-labelledby="payment-history-heading">
      <h2 id="payment-history-heading" className="dash-record-heading">Sandbox payment history</h2>
      {payments.length ? <PaymentTable payments={payments} /> : (
        <DashboardEmptyState icon={dashboardLinks.payments.icon} title="No invoices yet" heading="h3"
          action={{ href: dashboardLinks.orders.href, label: "View order history" }}>
          {customer.role === "CUSTOMER" ? "Sandbox order payments will appear here." : "Payment history is available to customer accounts."}
        </DashboardEmptyState>
      )}
    </section>
  );
}

export default function PaymentHistoryPage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.payments.label} description="Review payments for your UniProxy orders." />
      <DashboardContent render={(customer) => <PaymentHistory customer={customer} />} />
    </>
  );
}
