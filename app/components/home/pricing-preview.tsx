"use client";

import { useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { ButtonLink, CheckList, Icon, IconTile, SectionHeading } from "../ui";
import type { HomepageProduct } from "../../lib/catalog/catalog.server";
import { checkoutHref } from "../../lib/catalog/checkout-link";
import { formatRate, formatTotal } from "../../lib/catalog/pricing";
import type { CatalogSource } from "../../lib/catalog/types";

function subscribeToHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function readHash() {
  return window.location.hash;
}

function selectProduct(id: string) {
  window.history.replaceState(null, "", `#pricing-${id}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function PricingPanel({ product, catalogSource }: { product: HomepageProduct; catalogSource: CatalogSource }) {
  const [option, setOption] = useState(product.defaultPackage);
  const selected = product.packages[option];
  if (!selected) return <p className="surface config-unavailable" role="status">No preview packages are available.</p>;

  const showRateChart = product.unit === "GB";
  const highestRate = Math.max(...product.packages.map(({ totalCents, rateBasis }) => totalCents / (rateBasis ?? 1)));
  const href = checkoutHref(product.id, product.variant, selected.id, {},
    product.id === "dedicated" ? { country: "us", city: "", carrier: "" } : undefined, selected.totalCents);

  return (
    <div className="pricing-layout" role="tabpanel" id="pricing-panel" aria-labelledby={`pricing-tab-${product.id}`} data-tone={product.tone}>
      <div className="pricing-config surface">
        <div className="pricing-config-heading">
          <IconTile icon={product.icon} />
          <div><h3>{product.name}</h3><p>{product.description}</p></div>
        </div>
        <fieldset>
          <legend>{product.optionLabel}</legend>
          <div className="package-grid">
            {product.packages.map((pack, index) => (
              <label className="package-option" key={pack.name}>
                <input type="radio" name={`package-${product.id}`} checked={index === option} onChange={() => setOption(index)} />
                <span><strong>{pack.name}</strong><small>{pack.rateBasis ? `${formatRate(pack.totalCents, pack.rateBasis)}/${product.unit}` : formatTotal(pack.totalCents)}</small></span>
              </label>
            ))}
          </div>
        </fieldset>
        {showRateChart && (
          <div className="price-chart">
            <h4>Price per GB</h4>
            <p>Larger packages have a lower rate.</p>
            <div className="price-bars" aria-hidden="true">
              {product.packages.map((pack, index) => (
                <div key={pack.name} className="price-bar" data-selected={index === option} style={{ "--bar-size": `${(pack.totalCents / (pack.rateBasis ?? 1) / highestRate) * 100}%` } as CSSProperties}>
                  <span>{formatRate(pack.totalCents, pack.rateBasis ?? 1)}</span><i /><small>{pack.name}</small>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="pricing-note"><Icon name="checkCircle" /><span>
          {catalogSource === "catproxies" ? "Provisional live supplier catalog price in USD." : "Temporary sample price in USD."}
          {" "}Open the full pricing page for more plan options.
        </span></div>
      </div>
      <div className="pricing-summary surface">
        <div className="pricing-summary-top"><span>{product.label}</span><span className="price-chip">Your selection</span></div>
        <h3>{selected.name}</h3>
        <div className="price-total" aria-live="polite">
          <div><span>Estimated total</span><strong>{formatTotal(selected.totalCents)}</strong></div>
          {selected.rateBasis && <span>{formatRate(selected.totalCents, selected.rateBasis)} per {product.unit}</span>}
        </div>
        <h4>What’s included</h4>
        <CheckList items={product.features} />
        <ButtonLink href={href} arrow>Preview checkout</ButtonLink>
      </div>
    </div>
  );
}

export function PricingPreview({ products, catalogSource = "temporary" }: {
  products: readonly HomepageProduct[];
  catalogSource?: CatalogSource;
}) {
  const hash = useSyncExternalStore(subscribeToHash, readHash, () => "");
  const activeProduct = products.find((product) => hash === `#pricing-${product.id}`) ?? products[0];

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = products.length - 1;
    const targetIndex = {
      ArrowLeft: (index + last) % products.length,
      ArrowRight: (index + 1) % products.length,
      Home: 0,
      End: last,
    }[event.key];
    if (targetIndex === undefined) return;

    event.preventDefault();
    const nextId = products[targetIndex].id;
    selectProduct(nextId);
    document.getElementById(`pricing-tab-${nextId}`)?.focus();
  }

  return (
    <section id="pricing" className="section pricing-section">
      {products.map(({ id }) => <span className="pricing-anchor" id={`pricing-${id}`} key={id} />)}
      <div className="shell pricing-shell">
        <SectionHeading label="Pricing preview" title="Find a proxy plan that fits">
          Pick a proxy type and compare package sizes and estimated totals.
        </SectionHeading>
        <div className="pricing-tabs surface" role="tablist" aria-label="Proxy types">
          {products.map((product, index) => (
            <button
              type="button"
              key={product.id}
              id={`pricing-tab-${product.id}`}
              role="tab"
              aria-selected={activeProduct.id === product.id}
              aria-controls={activeProduct.id === product.id ? "pricing-panel" : undefined}
              tabIndex={activeProduct.id === product.id ? 0 : -1}
              data-tone={product.tone}
              onClick={() => selectProduct(product.id)}
              onKeyDown={(event) => handleTabKey(event, index)}
            >
              <IconTile icon={product.icon} />
              <span><strong>{product.label}</strong><small>{product.from}</small></span>
            </button>
          ))}
        </div>
        <PricingPanel key={activeProduct.id} product={activeProduct} catalogSource={catalogSource} />
      </div>
    </section>
  );
}
