"use client";

import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { checkoutHrefAt, resolveCheckoutSelection, type CheckoutPreviewPath, type CheckoutSelection } from "../../lib/catalog/checkout-link";
import { emptyLocation, getLocations, type LocationSelection } from "../../lib/catalog/locations";
import {
  calculateQuote, formatRate, formatTotal, getOfferChoices, getOfferTitle, normalizeExtraSelections, optionLabel, selectOffer,
} from "../../lib/catalog/pricing";
import { products, type ProductId } from "../../lib/catalog/products";
import type { CatalogSource, Choice, Offer, PublicProduct, Variant } from "../../lib/catalog/types";
import { ButtonLink, CheckList, Icon, IconTile } from "../ui";
import { showCatalogDiagnostics } from "./diagnostics";
import { ExtraControls, LocationFields, QuantityControl, RadioChoices } from "./config-controls";

function captionFor(offer: Offer, groupId: string, locationKind?: Variant["locations"]) {
  const basis = offer.basis;
  if (!basis || !(groupId === "traffic" || groupId === "ips" || groupId === "duration" && locationKind === "isp")) return undefined;
  return `${formatRate(offer.totalCents, basis.amount, basis.unit)}/${basis.unit}`;
}

function showOptions(variant: Variant, offer: Offer, index: number, onSelect: (index: number, id: string) => void,
  dashboardGroup?: "datacenter" | "traffic") {
  const group = variant.groups[index];
  const choices = getOfferChoices(variant, offer, index);
  const onChoose = (value: string) => onSelect(index, value);
  const value = offer.choices[group.id];
  if (group.display === "quantity" && dashboardGroup !== "datacenter") {
    return <QuantityControl key={group.id} group={group} choices={choices} value={value} onSelect={onChoose} />;
  }

  const options = choices.map((choice) => ({ choice, offer: selectOffer(variant, offer, index, choice.id) }));
  const captions = Object.fromEntries(options.map(({ choice, offer: available }) => {
    const rate = dashboardGroup === "datacenter" ? undefined : captionFor(available, group.id, variant.locations);
    return [choice.id, rate ?? choice.note ?? ""];
  }));
  const prices = dashboardGroup === "traffic"
    ? Object.fromEntries(options.map(({ choice, offer: available }) => [choice.id, formatTotal(available.totalCents)]))
    : undefined;
  const label = dashboardGroup === "datacenter" && group.id === "ips" ? "IP count" : group.label;
  return <RadioChoices key={group.id} label={label} choices={choices} value={value} onSelect={onChoose}
    captions={captions} prices={prices} term={prices ? variant.fixedTerm : undefined} segment={!dashboardGroup && group.display === "segment"} />;
}

function TrafficChart({ variant, offer, onSelect }: {
  variant: Variant;
  offer: Offer;
  onSelect: (index: number, id: string) => void;
}) {
  const index = variant.groups.findIndex(({ id }) => id === "traffic");
  if (index < 0) return null;
  const options = getOfferChoices(variant, offer, index).map((choice) => {
    const price = selectOffer(variant, offer, index, choice.id).totalCents;
    return { ...choice, price, rate: price / (choice.amount ?? 1) };
  });
  if (options.length < 2) return null;
  const max = Math.max(...options.map(({ rate }) => rate));

  return (
    <div className="price-chart catalog-chart">
      <h4>Price per GB</h4>
      <p>Compare the rate across available traffic packages.</p>
      <div className="price-bars">
        {options.map(({ id, amount, label, price, rate }) => {
          const selected = id === offer.choices.traffic;
          const displayRate = formatRate(price, amount ?? 1);
          return (
            <button className="price-bar" data-selected={selected} aria-pressed={selected} key={id} type="button"
              aria-label={`${label}, ${displayRate} per GB`} onClick={() => onSelect(index, id)}
              style={{ "--bar-size": `${rate / max * 100}%` } as CSSProperties}>
              <span>{displayRate}</span><i /><small>{label}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PriceBox({ totalCents, basis }: { totalCents: number; basis?: Offer["basis"] }) {
  return (
    <div className="price-total" aria-live="polite">
      <div><span>Estimated total</span><strong data-testid="selling-total">{formatTotal(totalCents)}</strong></div>
      {basis && <span>{formatRate(totalCents, basis.amount, basis.unit)} per {basis.unit}</span>}
    </div>
  );
}

function PlanIncludes({ variant, description = false }: { variant: Variant; description?: boolean }) {
  return (
    <section className="surface dash-plan-includes">
      <h3>{description ? "IPv6 Proxies" : "What’s included"}</h3>
      {description && <p>{variant.description} Use IPv6 plans with destinations that support IPv6.</p>}
      <CheckList items={variant.includes} />
    </section>
  );
}

function DurationCards({ productId, variant, offer, select, checkoutPath, dashboard }: {
  productId: ProductId;
  variant: Variant;
  offer: Offer;
  select: (index: number, id: string) => void;
  checkoutPath: CheckoutPreviewPath;
  dashboard: boolean;
}) {
  const dayIndex = variant.groups.findIndex(({ id }) => id === "duration");
  const durations = getOfferChoices(variant, offer, dayIndex);
  const speedIndex = variant.groups.findIndex(({ id }) => id === "speed");
  const speed = speedIndex >= 0 ? optionLabel(variant.groups[speedIndex], offer) : null;

  const durationOptions = (
    <>
      {speedIndex >= 0 && <div className="speed-picker surface">{showOptions(variant, offer, speedIndex, select)}</div>}
      <div className="duration-grid">
        {durations.map((duration) => {
          const current = selectOffer(variant, offer, dayIndex, duration.id);
          return (
            <article className="pricing-summary surface duration-option" key={duration.id}>
              <div className="pricing-summary-top"><span>{variant.label}</span><span className="price-chip">Unmetered</span></div>
              <h3>{duration.label}</h3>
              {speed && <p className="quote-description">{speed} fixed speed</p>}
              <PriceBox totalCents={current.totalCents} basis={current.basis} />
              {!dashboard && <CheckList items={variant.includes} />}
              <ButtonLink href={checkoutHrefAt(checkoutPath, productId, variant.id, current.id, {}, undefined, current.totalCents)}>Review order<span className="sr-only"> for {duration.label}</span></ButtonLink>
            </article>
          );
        })}
      </div>
    </>
  );

  return dashboard ? (
    <div className="dash-plan-layout dash-plan-layout--ipv6">
      <div>{durationOptions}</div>
      <PlanIncludes variant={variant} description />
    </div>
  ) : durationOptions;
}

function DatacenterSummary({ variant, offer, totalCents, action, catalogSource }: {
  variant: Variant;
  offer: Offer;
  totalCents: number;
  action: ReactNode;
  catalogSource: CatalogSource;
}) {
  return (
    <div className="dash-config-stack">
      <section className="surface dash-datacenter-summary" aria-label="Plan estimate">
        <PriceBox totalCents={totalCents} basis={offer.basis} />
        <div className="dash-datacenter-breakdown">
          <dl>
            {variant.groups.map((group) => (
              <div key={group.id}><dt>{group.id === "ips" ? "IP count" : group.label}</dt><dd>{optionLabel(group, offer)}</dd></div>
            ))}
            {totalCents !== offer.totalCents && (
              <div><dt>Add-ons</dt><dd>{formatTotal(totalCents - offer.totalCents)}</dd></div>
            )}
          </dl>
          {action}
          <p className="summary-footnote">Prices in USD{showCatalogDiagnostics && ` · [dev] ${catalogSource === "catproxies" ? "live catalog" : "temporary catalog"}`}</p>
        </div>
      </section>
      <PlanIncludes variant={variant} />
    </div>
  );
}

function SelectedPlan({ variant, productId, initial, checkoutPath, dashboard, catalogSource }: {
  variant: Variant;
  productId: ProductId;
  initial?: CheckoutSelection;
  checkoutPath: CheckoutPreviewPath;
  dashboard: boolean;
  catalogSource: CatalogSource;
}) {
  const [offerId, setOfferId] = useState(initial?.offer.id ?? variant.defaultOffer);
  const [extras, setExtras] = useState<Readonly<Record<string, number>>>(initial?.extras ?? {});
  const locations = getLocations(variant);
  const [location, setLocation] = useState<LocationSelection>(
    initial?.location ?? (variant.locations === "dedicated" ? { ...emptyLocation, country: locations[0]?.id ?? "" } : emptyLocation),
  );
  const offer = variant.offers.find(({ id }) => id === offerId) ?? variant.offers[0];

  if (!offer) return <UnavailablePlan />;

  const product = products[productId];
  const select = (index: number, choiceId: string) => {
    const next = selectOffer(variant, offer, index, choiceId);
    setOfferId(next.id);
    setExtras(normalizeExtraSelections(next, variant, extras));
  };
  if (variant.durationCards) return <DurationCards variant={variant} offer={offer} productId={productId} select={select}
    checkoutPath={checkoutPath} dashboard={dashboard} />;

  const { totalCents } = calculateQuote(offer, variant, extras);
  const activeExtras = normalizeExtraSelections(offer, variant, extras);
  const confirmedLocation = extras.carrier ? location : { ...location, carrier: "" };
  const checkoutAction = <ButtonLink href={checkoutHrefAt(checkoutPath, productId, variant.id, offer.id, activeExtras, confirmedLocation, totalCents)}>Review order</ButtonLink>;
  const extraControls = variant.extras && (
    <ExtraControls offer={offer} extras={variant.extras} selected={extras}
      onSelect={(id, count) => setExtras((current) => ({ ...current, [id]: count }))} />
  );

  if (dashboard && productId === "datacenter") {
    return (
      <div className="dash-plan-layout">
        <div className="dash-config-stack">
          {variant.groups.map((group, index) => (
            <div className="surface dash-config-group" data-group={group.id} key={group.id}>
              {showOptions(variant, offer, index, select, "datacenter")}
            </div>
          ))}
          {variant.note && <p className="pricing-note"><Icon name="pin" />{variant.note}</p>}
          {extraControls && <div className="surface dash-config-group">{extraControls}</div>}
        </div>
        <DatacenterSummary variant={variant} offer={offer} totalCents={totalCents} action={checkoutAction} catalogSource={catalogSource} />
      </div>
    );
  }

  if (dashboard && productId === "ipv6") {
    return (
      <div className="dash-plan-layout dash-plan-layout--ipv6">
        <div className="dash-config-stack">
          <div className="dash-traffic-packages">
            {variant.groups.map((_, index) => showOptions(variant, offer, index, select, "traffic"))}
          </div>
          <div className="surface dash-selection-bar">
            <div><span>Selected package</span><strong>{getOfferTitle(variant, offer)} IPv6</strong></div>
            <PriceBox totalCents={totalCents} basis={offer.basis} />
            {checkoutAction}
          </div>
          <details className="surface dash-rate-compare">
            <summary>Compare prices per GB</summary>
            <TrafficChart variant={variant} offer={offer} onSelect={select} />
          </details>
        </div>
        <PlanIncludes variant={variant} description />
      </div>
    );
  }

  const topGroups = variant.groups.map((group, index) => group.display === "segment" ? index : -1).filter((index) => index >= 0);
  const descriptions = variant.groups.filter(({ id }) => !["traffic", "ips"].includes(id)).map((group) => optionLabel(group, offer));
  if (variant.fixedTerm) descriptions.push(variant.fixedTerm);
  const checkoutHint = variant.locations === "dedicated" && !location.country ? "Choose a country to review your order." : null;

  return (
    <>
      {topGroups.map((index) => showOptions(variant, offer, index, select))}
      <div className="pricing-layout catalog-pricing-layout">
        <div className="pricing-config surface">
          <div className="pricing-config-heading">
            <IconTile icon={product.icon} />
            <div><h3>{variant.heading}</h3><p>{variant.description}</p></div>
          </div>
          {variant.locations === "dedicated" && <LocationFields key="dedicated-location" options={locations} selection={location} onSelect={setLocation} namedCarrier={false} dedicated />}
          {variant.groups.map((group, index) => group.display !== "segment" && showOptions(variant, offer, index, select))}
          <TrafficChart variant={variant} offer={offer} onSelect={select} />
          {extraControls}
          {variant.locations === "isp" && <LocationFields options={locations} selection={location} onSelect={setLocation} namedCarrier={Boolean(extras.carrier)} />}
          {variant.note && (
            <div className="pricing-note"><Icon name="checkCircle" /><span>{variant.note}</span></div>
          )}
        </div>
        <article className="pricing-summary surface">
          <div className="pricing-summary-top"><span>{variant.label}</span></div>
          <h3>{getOfferTitle(variant, offer)}</h3>
          {descriptions.length > 0 && <p className="quote-description">{descriptions.join(" · ")}</p>}
          <PriceBox totalCents={totalCents} basis={offer.basis} />
          <h4>What’s included</h4>
          <CheckList items={variant.includes} />
          {checkoutHint
            ? <p className="pricing-note" role="status"><Icon name="pin" /><span>{checkoutHint}</span></p>
            : checkoutAction}
          <p className="summary-footnote">Prices in USD{showCatalogDiagnostics && ` · [dev] ${catalogSource === "catproxies" ? "live catalog" : "temporary catalog"}`}</p>
        </article>
      </div>
    </>
  );
}

function UnavailablePlan() {
  return <div className="surface config-unavailable" role="status"><strong>Packages unavailable</strong><p>There are no selectable packages for this plan in the current preview.</p></div>;
}

function ConfiguratorPlans({ product, initial, checkoutPath, dashboard, catalogSource }: {
  product: PublicProduct;
  initial?: CheckoutSelection;
  checkoutPath: CheckoutPreviewPath;
  dashboard: boolean;
  catalogSource: CatalogSource;
}) {
  const bandwidth = dashboard && product.id === "ipv6" ? product.variants.find(({ id }) => id === "traffic") : undefined;
  const variants = bandwidth
    ? [bandwidth, ...product.variants.filter((variant) => variant !== bandwidth)]
    : product.variants;
  const [variantId, setVariantId] = useState(initial?.variant.id ?? variants[0]?.id);
  const variant = variants.find(({ id }) => id === variantId) ?? variants[0];
  const choices: Choice[] = variants.map(({ id, label }) => ({ id, label: dashboard && id === "traffic" ? "Bandwidth" : label }));
  const dedicated = product.id === "dedicated";

  return (
    <div className="catalog-configurator" data-tone={products[product.id].tone}>
      {variant && choices.length > 1 && (dedicated
        ? <div className="surface catalog-dedicated-modes"><RadioChoices label="Site category" choices={choices} value={variant.id} onSelect={setVariantId} /></div>
        : <RadioChoices label={product.id === "residential" ? "Residential pool" : "Plan type"} choices={choices} value={variant.id}
          onSelect={setVariantId} segment />)}
      {variant ? <SelectedPlan key={variant.id} variant={variant} productId={product.id} checkoutPath={checkoutPath} dashboard={dashboard}
        catalogSource={catalogSource}
        initial={initial?.variant.id === variant.id ? initial : undefined} /> : <UnavailablePlan />}
    </div>
  );
}

function subscribeToQuery(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function readQuery() {
  return window.location.search;
}

export function Configurator({ product, checkoutPath = "/checkout-preview", dashboard = false, catalogSource = "temporary" }: {
  product: PublicProduct;
  checkoutPath?: CheckoutPreviewPath;
  dashboard?: boolean;
  catalogSource?: CatalogSource;
}) {
  const search = useSyncExternalStore(subscribeToQuery, readQuery, () => "");
  const initial = search ? resolveCheckoutSelection(product, new URLSearchParams(search)) : null;
  return <ConfiguratorPlans key={search} product={product} initial={initial ?? undefined} checkoutPath={checkoutPath}
    dashboard={dashboard} catalogSource={catalogSource} />;
}
