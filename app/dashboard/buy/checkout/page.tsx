import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { CheckoutQuote } from "../../../components/catalog/checkout-quote";
import { DashboardContent, DashboardEmptyState, DashboardHeading } from "../../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../../components/dashboard/navigation";
import { TestOrderForm, TestOrderSubmit } from "../../../components/dashboard/test-order-form";
import { ButtonLink } from "../../../components/ui";
import { getCheckoutContext } from "../../../lib/catalog/checkout-context.server";
import { toCheckoutQuery, type CheckoutParameters } from "../../../lib/catalog/checkout-link";
import { createTestOrder } from "../../../lib/orders/actions";

export const metadata: Metadata = { title: "Checkout Preview" };

type CheckoutProps = { searchParams: Promise<CheckoutParameters> };

async function DashboardCheckoutSelection({ searchParams, customerId }: CheckoutProps & { customerId: string | null }) {
  const query = toCheckoutQuery(await searchParams);
  const context = getCheckoutContext(query);
  const buy = dashboardLinks.buy.href;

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
  const canCreate = customerId !== null;
  const quote = (
    <CheckoutQuote context={context} forOrder={canCreate}
      description="Prices come from the temporary catalog. Test orders are for verification only and will never be charged or fulfilled.">
      {canCreate && <TestOrderSubmit />}
      <ButtonLink href={`${buy}?${selection}#${context.id}`} variant="secondary">Change selection</ButtonLink>
    </CheckoutQuote>
  );

  return (
    <div className="catalog-page dash-catalog dash-checkout">
      {customerId !== null ? (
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
