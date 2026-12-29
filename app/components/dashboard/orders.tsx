import Link from "next/link";
import type { findCustomerOrder, listCustomerOrders } from "../../lib/orders/order-store";
import { datacenterLocations } from "../../lib/catalog/locations";
import { formatTotal } from "../../lib/catalog/pricing";
import { dashboardLinks } from "./navigation";
import { SandboxCredentialDownload, fulfillmentLabels } from "./proxy-plans";

type OrderSummary = Awaited<ReturnType<typeof listCustomerOrders>>[number];
type OrderDetails = NonNullable<Awaited<ReturnType<typeof findCustomerOrder>>>;

const orderDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const quantity = new Intl.NumberFormat("en-US");
const regionName = new Intl.DisplayNames(["en"], { type: "region" });
const productNames = { DATACENTER: "Datacenter", IPV6: "IPv6" } as const;

function OrderDate({ value }: { value: Date }) {
  return <time dateTime={value.toISOString()}>{orderDate.format(value)} UTC</time>;
}

const orderStatuses: Record<OrderSummary["status"], string> = {
  TEST: "Test order", AWAITING_PAYMENT: "Awaiting payment", PAID: "Paid",
};

function OrderStatus({ order }: { order: OrderSummary }) {
  return <>
    {order.payment?.deliverySuspendedAt
      ? <span className="dash-order-status" data-status="REVIEW_REQUIRED">Refund reported</span>
      : <span className="dash-order-status" data-status={order.status}>{orderStatuses[order.status]}</span>}
    {order.paymentEnvironment === "SANDBOX" && <><br /><small>Sandbox</small></>}
  </>;
}

const tableDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
});

// "UP-4F085B31768242F88080E4F58DE337AF" becomes "UP-4F085B31…337AF" in compact tables.
function shortReference(reference: string) {
  return reference.length > 20 ? `${reference.slice(0, 11)}…${reference.slice(-5)}` : reference;
}

export function OrderTable({ orders, label, compact = false }: { orders: OrderSummary[]; label: string; compact?: boolean }) {
  return (
    <div className="dash-order-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="dash-order-table">
        <thead>
          <tr><th scope="col">Reference</th><th scope="col">Package</th><th scope="col">Created (UTC)</th>
            <th scope="col" className="dash-num">Total</th><th scope="col">Status</th></tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <th scope="row">
                <Link href={`${dashboardLinks.orders.href}/${order.id}`} aria-label={`Order ${order.reference}`} title={order.reference}>
                  {compact ? shortReference(order.reference) : order.reference}
                </Link>
              </th>
              <td>{productNames[order.productType]} · {order.packageName}</td>
              <td><time dateTime={order.createdAt.toISOString()}>{tableDate.format(order.createdAt)}</time></td>
              <td className="dash-num">{formatTotal(order.sellingPriceCents)} <span className="dash-currency">{order.currency}</span></td>
              <td><OrderStatus order={order} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderDetailsPanels({ order }: { order: OrderDetails }) {
  const sandboxFulfillment = order.paymentEnvironment === "SANDBOX" ? order.fulfillment : null;
  const configuration = order.configuration;
  const options = configuration && typeof configuration === "object" && !Array.isArray(configuration) && Array.isArray(configuration.options)
    ? configuration.options : [];
  const otherOptions = options.flatMap((option) => {
    if (!option || typeof option !== "object" || Array.isArray(option)
      || typeof option.id !== "string" || typeof option.label !== "string" || typeof option.selection !== "string"
      || ["duration", "bandwidth", "traffic", "ips"].includes(option.id)) return [];
    return [{ id: option.id, label: option.label, value: option.selection }];
  });
  const allocation = order.countryAllocation;
  const countries = allocation && typeof allocation === "object" && !Array.isArray(allocation)
    ? Object.entries(allocation).flatMap(([id, count]) => {
      if (!/^[A-Z]{2}$/.test(id) || typeof count !== "number" || count <= 0) return [];
      const label = datacenterLocations.find((location) => location.id.toUpperCase() === id)?.label ?? regionName.of(id);
      return [{ id, label, count }];
    }) : [];
  const addOns = Array.isArray(order.addOns) ? order.addOns.flatMap((addon) => {
    if (!addon || typeof addon !== "object" || Array.isArray(addon) || typeof addon.id !== "string" || typeof addon.label !== "string") return [];
    return [{ id: addon.id, label: addon.label }];
  }) : [];

  return (
    <>
      <Link className="dash-order-link dash-order-back" href={dashboardLinks.orders.href}>Back to orders</Link>
      <div className="dash-panel-grid">
        <section className="surface dash-info-panel" aria-labelledby="order-summary">
          <h2 id="order-summary">Order summary</h2>
          <dl className="dash-details">
            <div><dt>Reference</dt><dd>{order.reference}</dd></div>
            <div><dt>Product</dt><dd>{productNames[order.productType]}</dd></div>
            <div><dt>Package</dt><dd>{order.packageName}</dd></div>
            <div><dt>Created</dt><dd><OrderDate value={order.createdAt} /></dd></div>
            <div><dt>Total</dt><dd>{formatTotal(order.sellingPriceCents)} {order.currency}</dd></div>
            <div><dt>Status</dt><dd><OrderStatus order={order} /></dd></div>
            {sandboxFulfillment && <div><dt>Sandbox fulfillment</dt><dd>{order.payment?.deliverySuspendedAt ? "Delivery suspended" : fulfillmentLabels[sandboxFulfillment.status]}</dd></div>}
          </dl>
          {order.status === "TEST" && <p className="dash-order-note">Test orders record your package selection.</p>}
          {order.payment?.deliverySuspendedAt ? <p className="dash-order-note">Proxy delivery is suspended after a verified refund.</p>
            : <SandboxCredentialDownload orderId={order.id} expiresAt={sandboxFulfillment?.proxyCredential?.expiresAt} />}
        </section>
        <section className="surface dash-info-panel" aria-labelledby="order-configuration">
          <h2 id="order-configuration">Package configuration</h2>
          <dl className="dash-details">
            <div><dt>Duration</dt><dd>{order.durationDays} {order.durationDays === 1 ? "day" : "days"}</dd></div>
            <div><dt>Bandwidth</dt><dd>{order.bandwidthGb ? `${quantity.format(order.bandwidthGb)} GB` : "Unlimited"}</dd></div>
            {order.ipQuantity !== null && <div><dt>IP quantity</dt><dd>{quantity.format(order.ipQuantity)}</dd></div>}
            {otherOptions.map(({ id, label, value }) => <div key={id}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {countries.length > 0 && (
            <>
              <h3>Country allocation</h3>
              <dl className="dash-details">
                {countries.map(({ id, label, count }) => <div key={id}><dt>{label}</dt><dd>{quantity.format(count)} IPs</dd></div>)}
              </dl>
            </>
          )}
          {order.productType === "DATACENTER" && (
            <>
              <h3>Selected add-ons</h3>
              {addOns.length ? <ul className="dash-order-addons">{addOns.map(({ id, label }) => <li key={id}>{label}</li>)}</ul>
                : <p>None selected.</p>}
            </>
          )}
        </section>
      </div>
    </>
  );
}
