import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { CheckoutQuote } from "../../../components/catalog/checkout-quote";
import { DashboardContent, DashboardEmptyState, DashboardHeading } from "../../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../../components/dashboard/navigation";
import { SandboxPaymentForm, SandboxPaymentSubmit } from "../../../components/dashboard/sandbox-payment-form";
import { TestOrderForm, TestOrderSubmit } from "../../../components/dashboard/test-order-form";
import { ButtonLink } from "../../../components/ui";
import { getCheckoutContext } from "../../../lib/catalog/checkout-context.server";
import { getCheckoutCatalog, getStorefrontDatacenterLocations } from "../../../lib/catalog/catalog-source.server";
import { toCheckoutQuery, type CheckoutParameters } from "../../../lib/catalog/checkout-link";
import { checkDatacenterAvailability } from "../../../lib/orders/datacenter-availability.actions";
import { createTestOrder } from "../../../lib/orders/actions";
import { startSandboxCheckout } from "../../../lib/orders/sandbox-checkout.actions";
import { isSandboxCheckoutEnabled } from "../../../lib/orders/sandbox-checkout.server";
import { isNowPaymentsSandboxConfigured } from "../../../lib/payments/nowpayments.server";

export const metadata: Metadata = { title: "Checkout Preview" };

type CheckoutProps = { searchParams: Promise<CheckoutParameters> };

async function DashboardCheckoutSelection({ searchParams, customerId }: CheckoutProps & { customerId: string | null }) {
  const query = toCheckoutQuery(await searchParams);
  const catalog = await getCheckoutCatalog();
  const buy = dashboardLinks.buy.href;

  if (!catalog.catalog) {
    return (
      <section className="surface">
        <DashboardEmptyState icon="cart" title="Live catalog unavailable" action={{ href: buy, label: "Back to plans" }}>
          The live supplier catalog is unavailable or stale. Temporary packages are not substituted.
        </DashboardEmptyState>
      </section>
    );
  }

  const context = getCheckoutContext(query, catalog.catalog, catalog.source);
  if (!context) {
    return (
      <section className="surface">
        <DashboardEmptyState icon="cart" title={query.size ? "This selection is unavailable" : "Choose a package first"}
          action={{ href: buy, label: "Browse plans" }}>
          Choose a current Datacenter or IPv6 package to preview its estimated price.
        </DashboardEmptyState>
      </section>
    );
  }

  const selection = context.query.toString();
  const stock = context.id === "datacenter"
    ? await getStorefrontDatacenterLocations()
    : null;
  const stockCapacity = stock?.locations.reduce((sum, location) => sum + (location.available ?? 0), 0) ?? 0;
  const hasDatacenterStock = context.id !== "datacenter" || (stock?.available === true
    && stockCapacity >= Number(context.selection.offer.choices.ips));
  const canCreate = customerId !== null && catalog.source === "temporary" && hasDatacenterStock;
  const cannotCreateForStock = customerId !== null && catalog.source === "temporary"
    && context.id === "datacenter" && !hasDatacenterStock;
  const sandboxCustomerId = (context.id === "ipv6" || context.id === "datacenter") && catalog.source === "catproxies" && catalog.freshness === "fresh"
    && isSandboxCheckoutEnabled() && isNowPaymentsSandboxConfigured() ? customerId : null;
  const canPayInSandbox = sandboxCustomerId !== null && hasDatacenterStock && !context.quoteNeedsConfirmation;
  const description = sandboxCustomerId
    ? "Try payment with a NOWPayments sandbox invoice. Sandbox orders are never fulfilled."
    : catalog.source === "catproxies"
      ? "Live supplier catalog preview using provisional listed-price pricing. This is not a test order and cannot be purchased or fulfilled."
      : "Temporary catalog estimate. Test orders are for verification only and will never be charged or fulfilled.";
  const quote = (
    <CheckoutQuote context={context} forOrder={canCreate} forSandbox={canPayInSandbox}
      allocationLocations={stock?.locations}
      availabilityAction={catalog.source === "catproxies" && !context.quoteNeedsConfirmation ? checkDatacenterAvailability : undefined}
      availabilityIdempotencyKey={!canPayInSandbox && catalog.source === "catproxies" && context.id === "datacenter" && !context.quoteNeedsConfirmation ? randomUUID() : undefined}
      reconfirmHref={`${buy}/checkout?${selection}`}
      description={description}>
      {canPayInSandbox
        ? <SandboxPaymentSubmit />
        : canCreate
          ? <TestOrderSubmit />
          : cannotCreateForStock
            ? <p className="checkout-account-link" role="status">Current Datacenter country stock is unavailable or insufficient. A test order cannot be created until stock can be validated.</p>
            : sandboxCustomerId && !hasDatacenterStock
              ? <p className="checkout-account-link" role="status">Current Datacenter country stock is unavailable or insufficient for sandbox payment.</p>
              : catalog.source === "catproxies"
                ? <p className="checkout-account-link" role="status">Live catalog previews cannot create test orders. Existing test orders remain separate and temporary-catalog only.</p>
                : null}
      <ButtonLink href={`${buy}?${selection}#${context.id}`} variant="secondary">Change selection</ButtonLink>
    </CheckoutQuote>
  );

  return (
    <div className="catalog-page dash-catalog dash-checkout">
      {canPayInSandbox ? (
        <SandboxPaymentForm key={`${sandboxCustomerId}:${selection}`} selection={selection} idempotencyKey={randomUUID()}
          checkoutAction={startSandboxCheckout.bind(null, sandboxCustomerId)}>
          {quote}
        </SandboxPaymentForm>
      ) : canCreate ? (
        <TestOrderForm key={`${customerId}:${selection}`} selection={selection} idempotencyKey={randomUUID()}
          createOrderAction={createTestOrder.bind(null, customerId)}>
          {quote}
        </TestOrderForm>
      ) : quote}
    </div>
  );
}

export default function DashboardCheckoutPage({ searchParams }: CheckoutProps) {
  return (
    <>
      <DashboardHeading title="Checkout Preview" description="Review your selected plan, options and estimated total." />
      <DashboardContent render={(user) => <DashboardCheckoutSelection searchParams={searchParams}
        customerId={user.role === "CUSTOMER" ? user.id : null} />} />
    </>
  );
}
