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
import { isCustomerTesting } from "../../../lib/customer-mode.server";
import { checkDatacenterAvailability } from "../../../lib/orders/datacenter-availability.actions";
import { createTestOrder } from "../../../lib/orders/actions";
import { startProductionCheckout, startSandboxCheckout } from "../../../lib/orders/sandbox-checkout.actions";
import { isSandboxCheckoutEnabled } from "../../../lib/orders/sandbox-checkout.server";
import { isNowPaymentsProductionCheckoutEnabled, isNowPaymentsSandboxConfigured } from "../../../lib/payments/nowpayments.server";

export const metadata: Metadata = { title: "Checkout" };

type CheckoutProps = { searchParams: Promise<CheckoutParameters> };

async function DashboardCheckoutSelection({ searchParams, customerId }: CheckoutProps & { customerId: string | null }) {
  const query = toCheckoutQuery(await searchParams);
  const catalog = await getCheckoutCatalog();
  const buy = dashboardLinks.buy.href;

  if (!catalog.catalog) {
    return (
      <section className="surface">
        <DashboardEmptyState title="Pricing unavailable" action={{ href: buy, label: "Back to plans" }}>
          Current prices are unavailable. Please check back shortly.
        </DashboardEmptyState>
      </section>
    );
  }

  const context = getCheckoutContext(query, catalog.catalog, catalog.source);
  if (!context) {
    return (
      <section className="surface">
        <DashboardEmptyState title={query.size ? "This selection is unavailable" : "Choose a package first"}
          action={{ href: buy, label: "Browse plans" }}>
          Choose a current Datacenter or IPv6 package to see its estimated price.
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
  const sandbox = isCustomerTesting();
  const canCreate = sandbox && customerId !== null && catalog.source === "temporary" && hasDatacenterStock;
  const sandboxCheckoutRequested = isSandboxCheckoutEnabled() && customerId !== null && catalog.source === "catproxies";
  const paymentsAvailable = sandbox ? sandboxCheckoutRequested && isNowPaymentsSandboxConfigured()
    : isNowPaymentsProductionCheckoutEnabled();
  const payingCustomerId = (context.id === "ipv6" || context.id === "datacenter") && catalog.freshness === "fresh"
    && catalog.source === "catproxies" && paymentsAvailable ? customerId : null;
  const canPay = payingCustomerId !== null && hasDatacenterStock && !context.quoteNeedsConfirmation;
  const description = sandbox && payingCustomerId
    ? "Sandbox checkout. Use test funds only. Fulfillment is simulated."
    : canCreate
      ? "Test orders save your selection without payment or delivery."
      : "Review your selected plan and estimated total.";
  const quote = (
    <CheckoutQuote context={context} forOrder={canCreate} forPayment={canPay}
      allocationLocations={stock?.available ? stock.locations : null}
      availabilityAction={catalog.source === "catproxies" && !context.quoteNeedsConfirmation ? checkDatacenterAvailability : undefined}
      availabilityIdempotencyKey={!canPay && catalog.source === "catproxies" && context.id === "datacenter" && !context.quoteNeedsConfirmation ? randomUUID() : undefined}
      reconfirmHref={`${buy}/checkout?${selection}`}
      description={description}>
      {canPay
        ? <SandboxPaymentSubmit sandbox={sandbox} />
        : canCreate
          ? <TestOrderSubmit />
          : catalog.source === "catproxies" && !payingCustomerId
            ? <p className="checkout-account-link" role="status">{sandboxCheckoutRequested
              ? "Sandbox payments are unavailable. Contact the preview operator."
              : "Payments are currently unavailable."}</p>
            : null}
      <ButtonLink href={`${buy}?${selection}#${context.id}`} variant="secondary">Change selection</ButtonLink>
    </CheckoutQuote>
  );

  return (
    <div className="catalog-page dash-catalog dash-checkout">
      {canPay ? (
        <SandboxPaymentForm key={`${payingCustomerId}:${selection}`} selection={selection} idempotencyKey={randomUUID()}
          checkoutAction={(sandbox ? startSandboxCheckout : startProductionCheckout).bind(null, payingCustomerId)}>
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
      <DashboardHeading title="Checkout" description="Review your selected plan, options and estimated total." />
      <DashboardContent render={(user) => <DashboardCheckoutSelection searchParams={searchParams}
        customerId={user.role === "CUSTOMER" ? user.id : null} />} />
    </>
  );
}
