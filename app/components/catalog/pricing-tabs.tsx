"use client";

import { useSyncExternalStore, type KeyboardEvent } from "react";
import type { CheckoutPreviewPath } from "../../lib/catalog/checkout-link";
import { products } from "../../lib/catalog/products";
import type { CatalogSource, PublicProduct } from "../../lib/catalog/types";
import { IconTile } from "../ui";
import { Configurator } from "./configurator";

type Tab = { product: PublicProduct; caption?: string };

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function readHash() {
  return window.location.hash.slice(1);
}

function selectTab(id: string) {
  window.history.replaceState(null, "", `#${id}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function PricingTabs({ tabs, checkoutPath, dashboard = false, catalogSource = "temporary" }: {
  tabs: readonly Tab[];
  checkoutPath?: CheckoutPreviewPath;
  dashboard?: boolean;
  catalogSource?: CatalogSource;
}) {
  const hash = useSyncExternalStore(subscribe, readHash, () => "");
  const current = tabs.find(({ product }) => product.id === hash) ?? tabs[0];
  if (!current) return <p className="surface config-unavailable" role="status">Pricing packages are currently unavailable.</p>;

  function tabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const target = {
      ArrowLeft: (index + last) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: last,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const id = tabs[target].product.id;
    selectTab(id);
    document.getElementById(`catalog-tab-${id}`)?.focus();
  }

  return (
    <div className="pricing-tabs-anchor">
      {tabs.map(({ product }) => <span className="pricing-anchor" id={product.id} key={product.id} />)}
      <div className="pricing-tabs catalog-tabs surface" role="tablist" aria-label="Proxy types">
        {tabs.map(({ product, caption }, index) => {
          const copy = products[product.id];
          const selected = current.product.id === product.id;
          return (
            <button key={product.id} id={`catalog-tab-${product.id}`} type="button" data-tone={copy.tone}
              role="tab" aria-selected={selected} aria-controls={selected ? "catalog-options" : undefined}
              tabIndex={selected ? 0 : -1} onClick={() => selectTab(product.id)} onKeyDown={(event) => tabKey(event, index)}>
              <IconTile icon={copy.icon} />
              <span><strong>{copy.label}</strong>{caption && <small>{caption}</small>}</span>
            </button>
          );
        })}
      </div>
      <div id="catalog-options" role="tabpanel" aria-labelledby={`catalog-tab-${current.product.id}`}>
        <Configurator key={current.product.id} product={current.product} checkoutPath={checkoutPath} dashboard={dashboard}
          catalogSource={catalogSource} />
      </div>
    </div>
  );
}
