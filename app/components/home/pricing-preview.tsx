"use client";

import { useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { ButtonLink, PageLink, SectionHeading } from "../ui";
import type { HomepageProduct } from "../../lib/catalog/catalog.server";
import { checkoutHref } from "../../lib/catalog/checkout-link";
import { formatRate, formatTotal } from "../../lib/catalog/pricing";
import type { CatalogSource } from "../../lib/catalog/types";
import { showCatalogDiagnostics } from "../catalog/diagnostics";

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
  if (!selected) return <p className="hp-unavailable" role="status">No packages are available for this network right now.</p>;

  const href = checkoutHref(product.id, product.variant, selected.id, {},
    product.id === "dedicated" ? { country: "us", city: "", carrier: "" } : undefined, selected.totalCents);

  // Savings are worked out from the listed packages: each package's unit rate against the highest one shown.
  const unitRates = product.packages.map((pack) => (pack.rateBasis ? pack.totalCents / pack.rateBasis : undefined));
  const highestRate = Math.max(0, ...unitRates.filter((rate): rate is number => rate !== undefined));
  const savingPercent = (rate?: number) => (rate && highestRate ? Math.round((1 - rate / highestRate) * 100) : 0);
  const selectedRate = unitRates[option];
  const baseline = product.packages[unitRates.indexOf(highestRate)];
  const savingCents = selected.rateBasis && selectedRate ? Math.round(highestRate * selected.rateBasis - selected.totalCents) : 0;

  return (
    <div className="hp-panel" role="tabpanel" id="pricing-panel" aria-labelledby={`pricing-tab-${product.id}`}>
      <div className="hp-options">
        <fieldset>
          <legend>{product.optionLabel}</legend>
          <div className="hp-option-grid">
            {product.packages.map((pack, index) => {
              const saving = savingPercent(unitRates[index]);
              return (
                <label className="hp-option" key={pack.name}>
                  <input type="radio" name={`package-${product.id}`} checked={index === option} onChange={() => setOption(index)} />
                  <span>
                    <span className="hp-option-top"><strong>{pack.name}</strong><i aria-hidden="true" /></span>
                    <small>{pack.rateBasis ? `${formatRate(pack.totalCents, pack.rateBasis)} per ${product.unit}` : formatTotal(pack.totalCents)}</small>
                    {saving > 0 && <em>Save {saving}%</em>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <p className="hp-note">
          Prices in USD. The total is confirmed when you review the order. <PageLink href="/pricing">More options on the pricing page</PageLink>.
          {showCatalogDiagnostics && ` [dev: ${catalogSource === "catproxies" ? "live supplier catalog" : "temporary catalog"}]`}
        </p>
      </div>
      <aside className="hp-summary" aria-label="Order summary">
        <p className="hp-summary-label">Your order</p>
        <dl className="hp-lines">
          <div><dt>{product.label}</dt><dd>{selected.name}</dd></div>
          {selected.rateBasis && selectedRate !== undefined && (
            <div><dt>Rate</dt><dd>{formatRate(selected.totalCents, selected.rateBasis)} per {product.unit}</dd></div>
          )}
          {savingCents > 0 && (
            <div className="hp-saving"><dt>Saved vs. {baseline?.name} rate</dt><dd>−{formatTotal(savingCents)}</dd></div>
          )}
        </dl>
        <div className="hp-total" aria-live="polite">
          <span>Estimated total</span>
          <strong>{formatTotal(selected.totalCents)}</strong>
        </div>
        <ButtonLink href={href} arrow>Review order</ButtonLink>
      </aside>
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
    <section id="pricing" className="section home-pricing">
      {products.map(({ id }) => <span className="pricing-anchor" id={`pricing-${id}`} key={id} />)}
      <div className="shell">
        <SectionHeading label="Pricing" title="Compare packages">
          Pick a package to see the total. Larger packages cost less per unit.
        </SectionHeading>
        <div className="hp-tabs" role="tablist" aria-label="Proxy types">
          {products.map((product, index) => (
            <button
              type="button"
              key={product.id}
              id={`pricing-tab-${product.id}`}
              role="tab"
              aria-selected={activeProduct.id === product.id}
              aria-controls={activeProduct.id === product.id ? "pricing-panel" : undefined}
              tabIndex={activeProduct.id === product.id ? 0 : -1}
              onClick={() => selectProduct(product.id)}
              onKeyDown={(event) => handleTabKey(event, index)}
            >
              <strong>{product.label}</strong>
              <span>{product.from}</span>
            </button>
          ))}
        </div>
        <PricingPanel key={activeProduct.id} product={activeProduct} catalogSource={catalogSource} />
      </div>
    </section>
  );
}
