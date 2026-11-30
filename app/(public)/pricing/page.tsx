import type { Metadata } from "next";
import { FaqSection } from "../../components/faq-section";
import { ButtonLink, IconTile, PageLink, SectionHeading } from "../../components/ui";
import { PricingTabs } from "../../components/catalog/pricing-tabs";
import { contactHref } from "../../components/home/content";
import { getPricingProducts, getStartingTotal } from "../../lib/catalog/catalog.server";
import { formatTotal } from "../../lib/catalog/pricing";
import { productHref, products, type ProductId } from "../../lib/catalog/products";

export const metadata: Metadata = {
  title: "Proxy Pricing | UniProxy",
  description: "Configure and compare Datacenter and IPv6 proxy packages.",
};

const questions = [
  ["How do I compare proxy plans?", "Choose the proxy type, then select the options shown for that product. The configurator updates the estimated total and displays the effective price per GB, IP or day where it applies."],
  ["What is the smallest order?", "The preview shows packages with a selling total of at least $10 USD. Minimum quantities can vary by product, billing term and package."],
  ["How are the plan types billed?", "Datacenter plans are priced by IP count, bandwidth and term. IPv6 plans are available by traffic or at a fixed speed for a selected term."],
  ["Are these live prices?", "The amounts come from a temporary pricing catalog. The checkout preview summarizes a selection without taking payment."],
] as const;

const comparisons = [
  { label: "Billing", field: "billing" },
  { label: "Targeting", field: "targeting" },
  { label: "Protocols", field: "protocols" },
] as const;

function comparisonLink(id: ProductId) {
  return id === "dedicated" ? "Configure dedicated ISP" : `Explore ${products[id].label.toLowerCase()}`;
}

export default function PricingPage() {
  const tabs = getPricingProducts().map((product) => {
    const startingTotal = getStartingTotal(product);
    return { product, caption: startingTotal === undefined ? "Unavailable" : `From ${formatTotal(startingTotal)}` };
  });

  return (
    <main id="main" className="catalog-page">
      <section className="catalog-price-intro">
        <div className="shell pricing-shell">
          <div className="catalog-title">
            <span className="eyebrow">Pricing preview</span>
            <h1>Proxy pricing for <em>Datacenter and IPv6</em></h1>
            <p>Choose a proxy type, then set the traffic, term or IP count for your workload. All prices are estimates in USD.</p>
          </div>
          <PricingTabs tabs={tabs} />
          <p className="catalog-pricing-source">Temporary catalog · Checkout preview only</p>
        </div>
      </section>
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
                  <IconTile icon={copy.icon} />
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
      <section className="section section--compact unlimited-section">
        <div className="shell pricing-shell">
          <div className="surface catalog-callout">
            <IconTile icon="message" />
            <div><h2>Planning for higher volume?</h2><p>Tell us the proxy type, traffic and coverage your project needs.</p></div>
            <ButtonLink href={contactHref} variant="secondary">Contact sales</ButtonLink>
          </div>
        </div>
      </section>
      <FaqSection questions={questions} />
    </main>
  );
}
