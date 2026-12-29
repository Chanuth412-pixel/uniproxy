import Link from "next/link";
import type { listSandboxProxyPlans } from "../../lib/fulfillment/dashboard.server";

type Plans = Awaited<ReturnType<typeof listSandboxProxyPlans>>;
export const fulfillmentLabels = {
  QUEUED: "Queued",
  COMPLETED: "Simulation complete",
  REVIEW_REQUIRED: "Needs review",
} as const;

export function SandboxCredentialDownload({ orderId, expiresAt }: { orderId: string; expiresAt: Date | undefined }) {
  if (!expiresAt) return null;
  if (expiresAt <= new Date()) return <span>Credentials expired</span>;
  return <a className="dash-order-link" href={`/api/proxies/${orderId}/credentials`}>Download sandbox credentials</a>;
}

export function SandboxProxyPlanTable({ plans, showAllowance = false }: { plans: Plans; showAllowance?: boolean }) {
  return (
    <div className="dash-order-table-wrap" role="region" aria-label="Sandbox proxy plans" tabIndex={0}>
      <table className="dash-order-table">
        <thead><tr><th scope="col">Order</th><th scope="col">Package</th><th scope="col">Fulfillment</th>
          <th scope="col">{showAllowance ? "Traffic allowance" : "Credentials"}</th></tr></thead>
        <tbody>{plans.map(({ orderId, order, status, payment, proxyCredential }) => (
          <tr key={orderId}>
            <th scope="row"><Link href={`/dashboard/orders/${orderId}`} className="dash-order-link">{order.reference}</Link></th>
            <td>{order.packageName}</td><td>{fulfillmentLabels[status]}</td>
            <td>{showAllowance ? (order.bandwidthGb ? `${order.bandwidthGb.toLocaleString("en-US")} GB` : "Unlimited")
              : payment.deliverySuspendedAt ? "Delivery suspended"
              : proxyCredential ? <SandboxCredentialDownload orderId={orderId} expiresAt={proxyCredential.expiresAt} /> : "Unavailable"}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
