import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountArea } from "../../components/auth/account-area";
import { fulfillmentLabels } from "../../components/dashboard/proxy-plans";
import { ButtonLink } from "../../components/ui";
import { requireAdmin } from "../../lib/auth/authorization.server";
import { isCustomerTesting } from "../../lib/customer-mode.server";
import { getDatabase } from "../../lib/db.server";
import { loadAdminOperations } from "../../lib/fulfillment/dashboard.server";
import "../../components/dashboard/dashboard.css";

export const metadata: Metadata = { title: "Administration | UniProxy", robots: { index: false } };

type AdminProps = { searchParams: Promise<{ status?: string | string[]; payments?: string | string[] }> };
const fulfillmentStatuses = ["QUEUED", "REVIEW_REQUIRED", "COMPLETED"] as const;
const purchaseLabels = {
  READY: "Ready",
  DISPATCHING: "Dispatching",
  UNKNOWN: "Outcome unknown",
  CONFIRMED: "Confirmed",
  REJECTED: "Rejected",
} as const;
const rejectionLabels: Record<string, string> = {
  INSUFFICIENT_BALANCE: "Insufficient supplier balance", STOCK_UNAVAILABLE: "Supplier stock unavailable", SUPPLIER_REJECTED: "Supplier rejected the purchase",
};
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

async function AdminAccount({ searchParams }: AdminProps) {
  const user = await requireAdmin();
  const { status, payments } = await searchParams;
  const filter = fulfillmentStatuses.find((value) => value === status);
  const { counts, jobs, environment, paymentReviews, uncertainInvoices, callbackQueue, reviews, uncertainAttempts, awaitingDelivery } =
    await loadAdminOperations(getDatabase(), user, filter, payments === "sandbox");
  return (
    <div className="admin-operations">
      <AccountArea email={user.email} heading="Administrator account">
        <ButtonLink href="/dashboard">Buyer dashboard</ButtonLink>
      </AccountArea>
      <div className="dash-panel-grid">
        <section className="surface dash-info-panel" aria-labelledby="admin-payments">
          <h2 id="admin-payments">{environment === "SANDBOX" ? "Sandbox payments" : "Production payments"}</h2>
          {!isCustomerTesting() && <Link className="dash-order-link" href={environment === "SANDBOX" ? "/admin" : "/admin?payments=sandbox"}>
            {environment === "SANDBOX" ? "View production payments" : "View sandbox payments"}
          </Link>}
          <dl className="dash-details">
            <div><dt>Payment events needing review</dt><dd>{paymentReviews}</dd></div>
            <div><dt>Uncertain invoice attempts</dt><dd>{uncertainInvoices}</dd></div>
            <div><dt>Pending callbacks and lookups</dt><dd>{callbackQueue._count._all}</dd></div>
            {callbackQueue._min.receivedAt && <div><dt>Oldest pending callback or lookup (UTC)</dt>
              <dd><time dateTime={callbackQueue._min.receivedAt.toISOString()}>{date.format(callbackQueue._min.receivedAt)}</time></dd></div>}
          </dl>
        </section>
        <section className="surface dash-info-panel" aria-labelledby="admin-fulfillment">
          <h2 id="admin-fulfillment">Simulated fulfillment</h2>
          <dl className="dash-details">
            {fulfillmentStatuses.map((value) => (
              <div key={value}><dt><Link className="dash-order-link" href={`/admin?status=${value}`}
                aria-current={filter === value ? "page" : undefined}>{fulfillmentLabels[value]}</Link></dt><dd>{counts[value] ?? 0}</dd></div>
            ))}
          </dl>
        </section>
      </div>
      {awaitingDelivery.length > 0 && <section className="surface" aria-labelledby="admin-paid-orders">
        <h2 id="admin-paid-orders" className="dash-record-heading">Paid orders awaiting delivery</h2>
        <ul>{awaitingDelivery.map((order) => <li key={order.id}>{order.reference} · {order.packageName}</li>)}</ul>
      </section>}
      {uncertainAttempts.length > 0 && <section className="surface" aria-labelledby="admin-uncertain-invoices">
        <h2 id="admin-uncertain-invoices" className="dash-record-heading">Unconfirmed invoice attempts</h2>
        <ul>{uncertainAttempts.map((attempt) => <li key={attempt.reference}>
          {attempt.reference} · {attempt.payment.order?.reference ?? "No order"} · {attempt.lastErrorCode?.replaceAll("_", " ") ?? "Unconfirmed"}
        </li>)}</ul>
      </section>}
      <section className="surface" aria-labelledby="admin-jobs">
        <div className="dash-record-heading dash-order-section-heading">
          <h2 id="admin-jobs">{filter ? fulfillmentLabels[filter] : "Recent fulfillment jobs"}</h2>
          {filter && <Link className="dash-order-link" href="/admin">Show all</Link>}
        </div>
        {jobs.length ? (
          <div className="dash-order-table-wrap" role="region" aria-label="Fulfillment jobs" tabIndex={0}>
            <table className="dash-order-table">
              <thead><tr><th scope="col">Order</th><th scope="col">Package</th><th scope="col">Queued at (UTC)</th>
                <th scope="col">Fulfillment</th><th scope="col">Purchase rehearsal</th></tr></thead>
              <tbody>{jobs.map((job) => (
                <tr key={job.orderId}>
                  <th scope="row">{job.order.reference}</th><td>{job.order.packageName}</td>
                  <td><time dateTime={job.createdAt.toISOString()}>{date.format(job.createdAt)}</time></td>
                  <td><strong>{fulfillmentLabels[job.status]}</strong>
                    {job.payment.deliverySuspendedAt ? <span>Delivery suspended after refund</span>
                      : job.failureCode && <span>Invalid purchase snapshot</span>}</td>
                  <td>{job.supplierPurchase ? <>
                    {purchaseLabels[job.supplierPurchase.status]}
                    {job.supplierPurchase.status === "UNKNOWN" && job.supplierPurchase.supplierReference && <div>Supplier order recorded</div>}
                    {job.supplierPurchase.rejectionReason && <div>{rejectionLabels[job.supplierPurchase.rejectionReason]}</div>}
                  </> : "No rehearsal recorded"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="dash-record-heading">No matching fulfillment jobs.</p>}
      </section>
      {reviews.length > 0 && <section className="surface" aria-labelledby="admin-payment-reviews">
        <h2 id="admin-payment-reviews" className="dash-record-heading">Recent payment reviews</h2>
        <div className="dash-order-table-wrap" role="region" aria-label="Payment events needing review" tabIndex={0}>
          <table className="dash-order-table">
            <thead><tr><th scope="col">Invoice reference</th><th scope="col">Provider payment ID</th><th scope="col">Source</th><th scope="col">Reason</th><th scope="col">Received (UTC)</th></tr></thead>
            <tbody>{reviews.map((review) => <tr key={review.id}>
              <th scope="row">{review.attemptReference ?? "Unmatched invoice"}</th>
              <td>{review.providerPaymentId}</td>
              <td>{review.source === "IPN" ? "Provider callback" : review.source === "RECOVERY" ? "Operator lookup" : "Reconciliation"}</td>
              <td>{review.reasonCode?.replaceAll("_", " ") ?? "Unspecified"}</td>
              <td><time dateTime={review.receivedAt.toISOString()}>{date.format(review.receivedAt)}</time></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
    </div>
  );
}

export default function Admin({ searchParams }: AdminProps) {
  return (
    <main id="main" className="catalog-page checkout-page">
      <div className="shell pricing-shell">
        <div className="catalog-title"><h1>Administration</h1></div>
        <Suspense fallback={<p role="status">Checking administrator access…</p>}>
          <AdminAccount searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
