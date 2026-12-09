import Link from "next/link";
import type { findCustomerOrder, listCustomerOrders } from "../../lib/orders/order-store";
import { datacenterLocations } from "../../lib/catalog/locations";
import { formatTotal } from "../../lib/catalog/pricing";
import { dashboardLinks } from "./navigation";

type OrderSummary = Awaited<ReturnType<typeof listCustomerOrders>>[number];
type OrderDetails = NonNullable<Awaited<ReturnType<typeof findCustomerOrder>>>;

const orderDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const quantity = new Intl.NumberFormat("en-US");
const productNames = { DATACENTER: "Datacenter", IPV6: "IPv6" } as const;
const pricingSources = {
  TEMPORARY_CATALOG: "Temporary catalog",
  CATPROXIES_LISTED_PRICE: "CatProxies listed price (provisional)",
} as const;

function OrderDate({ value }: { value: Date }) {
  return <time dateTime={value.toISOString()}>{orderDate.format(value)} UTC</time>;
}

function OrderStatus({ status }: { status: OrderSummary["status"] }) {
  return <span className="dash-order-status">{status === "TEST" ? "Test order" : status}</span>;
}

export function OrderTable({ orders, label }: { orders: OrderSummary[]; label: string }) {
  return (
    <div className="dash-order-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="dash-order-table">
        <thead>
          <tr><th scope="col">Reference</th><th scope="col">Product and package</th><th scope="col">Created</th>
            <th scope="col">Total</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Order details</span></th></tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <th scope="row">{order.reference}</th>
              <td><strong>{productNames[order.productType]}</strong><span>{order.packageName}</span></td>
              <td><OrderDate value={order.createdAt} /></td>
              <td className="dash-order-price">{formatTotal(order.sellingPriceCents)} {order.currency}</td>
              <td><OrderStatus status={order.status} /></td>
              <td><Link className="dash-order-link" href={`${dashboardLinks.orders.href}/${order.id}`}
                aria-label={`View details for ${order.reference}`}>View details</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderDetailsPanels({ order }: { order: OrderDetails }) {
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
  const countries = datacenterLocations.flatMap(({ id, label }) => {
    const count = allocation && typeof allocation === "object" && !Array.isArray(allocation) ? allocation[id.toUpperCase()] : undefined;
    return typeof count === "number" && count > 0 ? [{ id, label, count }] : [];
  });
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
            <div><dt>Status</dt><dd><OrderStatus status={order.status} /></dd></div>
            <div><dt>Pricing source</dt><dd>{pricingSources[order.pricingSource]}</dd></div>
          </dl>
          {order.status === "TEST"
            ? <p className="dash-order-note">This is a test order. It will never be charged or fulfilled.</p>
            : order.pricingSource === "CATPROXIES_LISTED_PRICE" && <p className="dash-order-note">This is a sandbox order. It will never be fulfilled.</p>}
        </section>
        <section className="surface dash-info-panel" aria-labelledby="order-configuration">
          <h2 id="order-configuration">Package configuration</h2>
          <dl className="dash-details">
            <div><dt>Package ID</dt><dd>{order.packageId}</dd></div>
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
