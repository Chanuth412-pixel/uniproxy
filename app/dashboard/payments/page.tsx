import type { Metadata } from "next";
import { DashboardContent, DashboardEmptyState, DashboardHeading, type DashboardUser } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { PaymentTable } from "../../components/dashboard/payment-table";
import { getDatabase } from "../../lib/db.server";
import { listCustomerOrderPayments } from "../../lib/payments/payment-store.server";
import { isCustomerTesting } from "../../lib/customer-mode.server";

export const metadata: Metadata = { title: dashboardLinks.payments.label };

async function PaymentHistory({ customer }: { customer: DashboardUser }) {
  const sandbox = isCustomerTesting();
  const payments = customer.role === "CUSTOMER" ? await listCustomerOrderPayments(getDatabase(), customer, sandbox ? "SANDBOX" : "PRODUCTION") : [];

  return (
    <section className="surface" aria-labelledby="payment-history-heading">
      <h2 id="payment-history-heading" className="dash-record-heading">Payment history</h2>
      {payments.length ? <PaymentTable payments={payments} sandbox={sandbox} /> : (
        <DashboardEmptyState title="No payments yet" heading="h3"
          action={{ href: dashboardLinks.orders.href, label: "View order history" }}>
          {customer.role === "CUSTOMER" ? "Your payment history will appear here." : "Payment history is available to customer accounts."}
        </DashboardEmptyState>
      )}
    </section>
  );
}

export default function PaymentHistoryPage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.payments.label} />
      <DashboardContent render={(customer) => <PaymentHistory customer={customer} />} />
    </>
  );
}
