import type { Metadata } from "next";
import { CheckoutQuote } from "../../../components/catalog/checkout-quote";
import { DashboardContent, DashboardEmptyState, DashboardHeading } from "../../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../../components/dashboard/navigation";
import { ButtonLink } from "../../../components/ui";
import { getCheckoutContext } from "../../../lib/catalog/checkout-context.server";
import { toCheckoutQuery, type CheckoutParameters } from "../../../lib/catalog/checkout-link";

export const metadata: Metadata = { title: "Checkout Preview" };

type CheckoutProps = { searchParams: Promise<CheckoutParameters> };

async function DashboardCheckoutSelection({ searchParams }: CheckoutProps) {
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

  return (
    <div className="catalog-page dash-catalog dash-checkout">
      <CheckoutQuote context={context} description="Estimate from the temporary catalog. Ordering and payment are currently unavailable.">
        <ButtonLink href={`${buy}?${context.query}#${context.id}`} variant="secondary">Change selection</ButtonLink>
      </CheckoutQuote>
    </div>
  );
}

export default function DashboardCheckoutPage({ searchParams }: CheckoutProps) {
  return (
    <>
      <DashboardHeading title="Checkout Preview" description="Review your selected plan, options and estimated total." />
      <DashboardContent render={() => <DashboardCheckoutSelection searchParams={searchParams} />} />
    </>
  );
}
