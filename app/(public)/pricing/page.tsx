import type { Metadata } from "next";
import { Suspense } from "react";
import { FaqSection } from "../../components/faq-section";
import { ButtonLink, PageLink, SectionHeading } from "../../components/ui";
import { PricingTabs } from "../../components/catalog/pricing-tabs";
import { contactHref } from "../../components/home/content";
import { getStartingTotal } from "../../lib/catalog/catalog.server";
import { getStorefrontCatalog } from "../../lib/catalog/catalog-source.server";
import { showCatalogDiagnostics } from "../../components/catalog/diagnostics";
import { formatTotal, minimumSellingCents } from "../../lib/catalog/pricing";
import { productHref, products, type ProductId } from "../../lib/catalog/products";

export const metadata: Metadata = {
  title: "Proxy Pricing | UniProxy",
  description: "Configure and compare Datacenter and IPv6 proxy packages.",
};

const questions = [
  ["How do I compare proxy plans?", "Choose the proxy type, then select the options shown for that product. The configurator updates the estimated total and displays the effective price per GB, IP or day where it applies."],
  ["What is the smallest order?", `Packages start at ${formatTotal(minimumSellingCents)} USD. Minimum quantities vary by product, term and package.`],
  ["How are the plan types billed?", "Datacenter plans are priced by IP count, bandwidth and term. IPv6 plans are priced by traffic package or by speed and term."],
  ["Are these prices final?", "Prices are estimates in USD. Review your selection and total before placing an order."],
] as const;

const comparisons = [
  { label: "Billing", field: "billing" },
  { label: "Targeting", field: "targeting" },
  { label: "Protocols", field: "protocols" },
] as const;

function comparisonLink(id: ProductId) {
  return id === "dedicated" ? "Configure dedicated ISP" : `View ${products[id].label} plans`;
}

async function PricingTabsCatalog() {
  const catalog = await getStorefrontCatalog();
  if (!catalog.products) {
    return <p className="surface config-unavailable" role="status">
      Pricing is temporarily unavailable. Please check back shortly.
    </p>;
  }
  if (!catalog.products.length) {
    return <p className="surface config-unavailable" role="status">No packages are available right now.</p>;
  }

  const tabs = catalog.products.map((product) => {
    const startingTotal = getStartingTotal(product);
    return { product, caption: startingTotal === undefined ? "Unavailable" : `From ${formatTotal(startingTotal)}` };
  });

  return (
    <>
      <PricingTabs tabs={tabs} catalogSource={catalog.source} />
      {catalog.source === "catproxies" && catalog.freshness === "stale" && (
        <p className="catalog-pricing-source" role="status">These prices may be out of date. Please check back for current prices before continuing.</p>
      )}
      {showCatalogDiagnostics && (
        <p className="catalog-pricing-source">[dev] {catalog.source === "catproxies" ? "Live supplier catalog" : "Temporary catalog · checkout preview only"}</p>
      )}
    </>
  );
}

async function PricingComparison() {
  const catalog = await getStorefrontCatalog();
  if (!catalog.products?.length) return null;
  const tabs = catalog.products.map((product) => {
    const startingTotal = getStartingTotal(product);
    return { product, caption: startingTotal === undefined ? "Unavailable" : `From ${formatTotal(startingTotal)}` };
  });

  return (
    <section id="compare" className="section catalog-compare">
      <div className="shell pricing-shell">
        <SectionHeading label="Compare" title="Which proxy fits your workload?">
          Compare billing, location targeting and protocols before you choose a package.
        </SectionHeading>
        <table className="surface catalog-comparison-table">
          <caption className="sr-only">Compare proxy plans</caption>
          <thead>
            <tr><th scope="col">Proxy type</th>{tabs.map(({ product }) => (
              <th scope="col" key={product.id} data-tone={products[product.id].tone}>{products[product.id].label}</th>
            ))}</tr>
          </thead>
          <tbody>
            <tr><th scope="row">Starting total</th>{tabs.map(({ product, caption }) => <td key={product.id}>{caption}</td>)}</tr>
            {comparisons.map(({ label, field }) => (
              <tr key={field}><th scope="row">{label}</th>{tabs.map(({ product }) => <td key={product.id}>{products[product.id][field]}</td>)}</tr>
            ))}
            <tr><th scope="row">Plans</th>{tabs.map(({ product }) => (
              <td key={product.id} data-tone={products[product.id].tone}><PageLink href={productHref(product.id)}>{comparisonLink(product.id)}</PageLink></td>
            ))}</tr>
          </tbody>
        </table>
        <div className="catalog-compare-grid catalog-comparison-cards">
          {tabs.map(({ product, caption }) => {
            const copy = products[product.id];
            return (
              <article className="surface compare-card" key={product.id} data-tone={copy.tone}>
                <h3>{copy.name}</h3><p>{caption}</p>
                <dl>
                  {comparisons.map(({ label, field }) => <div key={field}><dt>{label}</dt><dd>{copy[field]}</dd></div>)}
                </dl>
                <PageLink href={productHref(product.id)}>{comparisonLink(product.id)}</PageLink>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default function PricingPage() {
  return (
    <main id="main" className="catalog-page">
      <section className="catalog-price-intro">
        <div className="shell pricing-shell">
          <div className="catalog-title">
            <h1>Proxy pricing for <em>Datacenter and IPv6</em></h1>
            <p>Choose a proxy type, then set the IP count, traffic and term. Prices are in USD and the total updates as you go.</p>
          </div>
          <Suspense fallback={<p className="surface config-unavailable" role="status" aria-busy="true">Loading pricing packages…</p>}>
            <PricingTabsCatalog />
          </Suspense>
        </div>
      </section>
      <Suspense fallback={<section className="section catalog-compare"><div className="shell pricing-shell">
        <p className="config-unavailable" role="status" aria-busy="true">Loading catalog comparison…</p>
      </div></section>}>
        <PricingComparison />
      </Suspense>
      <section className="section section--compact unlimited-section">
        <div className="shell pricing-shell">
          <div className="surface catalog-callout">
            <div><h2>Planning for higher volume?</h2><p>Tell us the proxy type, traffic and coverage your project needs.</p></div>
            <ButtonLink href={contactHref} variant="secondary">Contact sales</ButtonLink>
          </div>
        </div>
      </section>
      <FaqSection questions={questions} />
    </main>
  );
}
