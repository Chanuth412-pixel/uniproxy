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
import { SandboxProxyPlanTable } from "../components/dashboard/proxy-plans";
import { ButtonLink } from "../components/ui";
import { getDatabase } from "../lib/db.server";
import { isCustomerTesting } from "../lib/customer-mode.server";
import {
  listCustomerOrders,
  summarizeCustomerOrders,
} from "../lib/orders/order-store";
import { countReadySandboxPlans, listSandboxProxyPlans } from "../lib/fulfillment/dashboard.server";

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
  const testing = isCustomerTesting();

  const [summary, orders, plans, readyPlans] = await Promise.all([
    summarizeCustomerOrders(database, user.id),
    listCustomerOrders(database, user.id, 5),
    listSandboxProxyPlans(database, user, 3),
    countReadySandboxPlans(database, user),
  ]);

  return (
    <>
      <dl className="dash-stats">
        {testing && <div>
          <dt>Ready sandbox plans</dt>
          <dd>{readyPlans}</dd>
          <dd className="dash-stat-note">
            {readyPlans ? "Simulated fulfillment" : "None ready yet"}
          </dd>
        </div>}

        <div>
          <dt>Orders</dt>
          <dd>{summary.total}</dd>
          {testing && <dd className="dash-stat-note">{ordersNote(summary)}</dd>}
        </div>

        <div>
          <dt>Awaiting payment</dt>
          <dd>{summary.awaitingPayment}</dd>
          <dd className="dash-stat-note">
            {summary.awaitingPayment ? (
              <Link href={dashboardLinks.payments.href}>View payments</Link>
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
            Download your proxy credentials from{" "}
            <Link href={dashboardLinks.proxies.href}>My proxies</Link>.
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
          <SandboxProxyPlanTable plans={plans} />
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
