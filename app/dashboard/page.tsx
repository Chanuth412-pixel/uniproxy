import type { Metadata } from "next";
import Link from "next/link";
import {
  DashboardContent,
  DashboardHeading,
  DashboardEmptyState,
  type DashboardUser,
} from "../components/dashboard/dashboard-page";
import { dashboardLinks } from "../components/dashboard/navigation";
import { OrderTable } from "../components/dashboard/orders";
import { ProxyPlanTable } from "../components/dashboard/proxy-plans";
import { ButtonLink } from "../components/ui";
import { getDatabase } from "../lib/db.server";
import {
  listCustomerOrders,
  summarizeCustomerOrders,
} from "../lib/orders/order-store";
import { listCustomerProxyPlans } from "../lib/fulfillment/dashboard.server";

export const metadata: Metadata = {
  title: dashboardLinks.overview.label,
};

function ordersNote({ total, test }: { total: number; test: number }) {
  if (!total) return "None yet";
  if (test === total) return total === 1 ? "A test order" : "All test orders";
  return test ? `${test} test` : "No test orders";
}

async function Overview({ user }: { user: DashboardUser }) {
  const database = getDatabase();

  const [summary, orders, plans, readyPlans] = await Promise.all([
    summarizeCustomerOrders(database, user.id),
    listCustomerOrders(database, user.id, 5),
    listCustomerProxyPlans(database, user, 3),
    user.role === "CUSTOMER"
      ? database.orderFulfillment.count({
          where: {
            executionMode: "SIMULATED",
            status: "COMPLETED",
            order: {
              customerId: user.id,
              customer: { role: "CUSTOMER" },
              status: "PAID",
            },
            payment: {
              is: { deliverySuspendedAt: null },
            },
            proxyCredential: {
              is: { expiresAt: { gt: new Date() } },
            },
          },
        })
      : Promise.resolve(0),
  ]);

  return (
    <>
      <dl className="dash-stats">
        <div>
          <dt>Ready sandbox plans</dt>
          <dd>{readyPlans}</dd>
          <dd className="dash-stat-note">
            {readyPlans ? "Simulated fulfillment" : "None ready yet"}
          </dd>
        </div>

        <div>
          <dt>Orders</dt>
          <dd>{summary.total}</dd>
          <dd className="dash-stat-note">{ordersNote(summary)}</dd>
        </div>

        <div>
          <dt>Awaiting payment</dt>
          <dd>{summary.awaitingPayment}</dd>
          <dd className="dash-stat-note">
            {summary.awaitingPayment ? (
              <Link href={dashboardLinks.payments.href}>Open invoices</Link>
            ) : "Nothing due"}
          </dd>
        </div>
      </dl>

      <div className="dash-overview">
        <section aria-labelledby="dash-connect-heading">
          <h2 id="dash-connect-heading" className="dash-section-title">
            Connection format
          </h2>

          <dl className="dash-panel dash-spec">
            <div>
              <dt>Endpoint</dt>
              <dd className="dash-mono">http://USER:PASS@HOST:PORT</dd>
            </div>
            <div>
              <dt>Protocols</dt>
              <dd>HTTP and SOCKS5. Datacenter also supports UDP.</dd>
            </div>
            <div>
              <dt>Auth</dt>
              <dd>Username and password. Datacenter can use IP binding instead.</dd>
            </div>
          </dl>

          <p className="dash-note">
            Find available sandbox credentials under{" "}
            <Link href={dashboardLinks.proxies.href}>My proxies</Link>.
            Live proxy provisioning is not enabled.
          </p>
        </section>

        <section aria-labelledby="recent-orders-heading">
          <div className="dash-section-title">
            <h2 id="recent-orders-heading">Recent orders</h2>
            {orders.length > 0 && (
              <Link href={dashboardLinks.orders.href}>All orders</Link>
            )}
          </div>

          {orders.length ? (
            <div className="dash-panel">
              <OrderTable orders={orders} label="Recent orders" compact />
            </div>
          ) : (
            <p className="dash-panel dash-inline-empty">
              No orders yet. Orders you place are listed here with their status.
            </p>
          )}
        </section>
      </div>

      <section
        className="surface dash-recent-orders"
        aria-labelledby="dash-overview-plans"
      >
        <div className="dash-record-heading dash-order-section-heading">
          <h2 id="dash-overview-plans">My Plans</h2>

          {plans.length > 0 && (
            <Link
              className="dash-order-link"
              href={dashboardLinks.proxies.href}
            >
              View all plans
            </Link>
          )}
        </div>

        {plans.length ? (
          <ProxyPlanTable plans={plans} />
        ) : (
          <DashboardEmptyState
            title="No plans yet"
            heading="h3"
            action={{
              href: dashboardLinks.buy.href,
              label: "Browse Plans",
            }}
          >
            Compare Datacenter and IPv6 plans.
          </DashboardEmptyState>
        )}
      </section>
    </>
  );
}

export default function Dashboard() {
  return (
    <>
      <DashboardHeading
        title={dashboardLinks.overview.label}
        actions={
          <ButtonLink href={dashboardLinks.buy.href}>
            Buy proxies
          </ButtonLink>
        }
      />

      <DashboardContent render={(user) => <Overview user={user} />} />
    </>
  );
}
