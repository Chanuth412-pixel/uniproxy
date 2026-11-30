import type { Metadata } from "next";
import { DashboardContent, DashboardEmptyState, DashboardHeading } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { OrderTable } from "../../components/dashboard/orders";
import { ButtonLink } from "../../components/ui";
import { getDatabase } from "../../lib/db.server";
import { listCustomerOrderPage, type OrderHistorySearch } from "../../lib/orders/order-store";

export const metadata: Metadata = { title: dashboardLinks.orders.label };

type OrderHistoryProps = { searchParams: Promise<OrderHistorySearch> };

async function OrderHistory({ customerId, searchParams }: OrderHistoryProps & { customerId: string }) {
  const page = await listCustomerOrderPage(getDatabase(), customerId, await searchParams);
  const ordersHref = dashboardLinks.orders.href;

  return (
    <section className="surface" aria-labelledby="order-history-heading">
      <h2 id="order-history-heading" className="dash-record-heading">Order history</h2>
      {page?.orders.length ? (
        <>
          <OrderTable orders={page.orders} label="Order history" />
          {(page.newerCursor || page.olderCursor) && (
            <nav className="dash-order-pagination" aria-label="Order history pagination">
              {page.newerCursor && <ButtonLink href={`${ordersHref}?before=${page.newerCursor}`} variant="secondary">Newer orders</ButtonLink>}
              {page.olderCursor && <ButtonLink href={`${ordersHref}?after=${page.olderCursor}`} variant="secondary">Older orders</ButtonLink>}
            </nav>
          )}
        </>
      ) : (
        <DashboardEmptyState icon="receipt" title={page ? "No orders yet" : "This page of orders is unavailable"} heading="h3"
          action={page ? { href: dashboardLinks.buy.href, label: "Browse plans" } : { href: ordersHref, label: "Back to newest orders" }}>
          {page ? "Orders will appear here after you place them." : "Return to the newest orders to continue browsing."}
        </DashboardEmptyState>
      )}
    </section>
  );
}

export default function OrderHistoryPage({ searchParams }: OrderHistoryProps) {
  return (
    <>
      <DashboardHeading title={dashboardLinks.orders.label} description="Review your proxy orders and their status." />
      <DashboardContent render={(user) => <OrderHistory customerId={user.id} searchParams={searchParams} />} />
    </>
  );
}
