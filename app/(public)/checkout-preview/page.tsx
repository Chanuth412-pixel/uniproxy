import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { CheckoutQuote } from "../../components/catalog/checkout-quote";
import { ButtonLink, Icon, IconTile, PageLink } from "../../components/ui";
import { readRequestUser } from "../../lib/auth/authorization.server";
import { getCheckoutContext } from "../../lib/catalog/checkout-context.server";
import { accountHref, editSelectionHref, toCheckoutQuery, type CheckoutParameters } from "../../lib/catalog/checkout-link";

export const metadata: Metadata = { title: "Checkout Preview | UniProxy", robots: { index: false, follow: false } };

type CheckoutProps = { searchParams: Promise<CheckoutParameters> };

function CheckoutState({ empty }: { empty: boolean }) {
  return (
    <div className="surface config-unavailable">
      <IconTile icon="cart" />
      <h2>{empty ? "Choose a package first" : "This selection is unavailable"}</h2>
      <p>{empty ? "Select a Datacenter or IPv6 plan to open a checkout preview." : "Choose a current Datacenter or IPv6 package to get a new estimate."}</p>
      <ButtonLink href="/pricing">View pricing</ButtonLink>
    </div>
  );
}

async function CheckoutAccountLinks({ query }: { query: URLSearchParams }) {
  const user = await readRequestUser().catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });

  if (user) {
    return user.role === "CUSTOMER"
      ? <ButtonLink href={`/dashboard/buy/checkout?${query}`}>Continue to test checkout</ButtonLink>
      : <ButtonLink href="/admin">Go to your account</ButtonLink>;
  }

  return (
    <>
      <ButtonLink href={accountHref("/register", query)}>Create an account</ButtonLink>
      <p className="checkout-account-link">Already have an account? <PageLink href={accountHref("/login", query)}>Log in</PageLink></p>
    </>
  );
}

async function CheckoutSelection({ searchParams }: CheckoutProps) {
  const query = toCheckoutQuery(await searchParams);
  const context = getCheckoutContext(query);
  if (!context) return <CheckoutState empty={query.size === 0} />;
  const { id, selection: { variant, offer, extras, location } } = context;

  return (
    <CheckoutQuote context={context} description="Temporary catalog estimate. Your selection stays on this preview when you sign in.">
      <Suspense fallback={<p className="checkout-account-link" role="status">Checking account…</p>}>
        <CheckoutAccountLinks query={context.query} />
      </Suspense>
      <ButtonLink href={editSelectionHref(id, variant.id, offer.id, extras, location)} variant="secondary">Change selection</ButtonLink>
    </CheckoutQuote>
  );
}

export default function CheckoutPreview({ searchParams }: CheckoutProps) {
  return (
    <main id="main" className="catalog-page checkout-page">
      <div className="shell pricing-shell">
        <div className="catalog-title">
          <span className="eyebrow"><Icon name="cart" /> Order preview</span>
          <h1>Checkout preview</h1>
          <p>Review your proxy package, selected options and estimated total.</p>
        </div>
        <Suspense fallback={<div className="surface config-unavailable" role="status" aria-busy="true">Loading your selection…</div>}>
          <CheckoutSelection searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
