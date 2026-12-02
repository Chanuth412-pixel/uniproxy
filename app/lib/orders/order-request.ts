import { createHash } from "node:crypto";
import type { Catalog, CatalogPricingSource } from "../catalog/catalog.server";
import { resolveCheckoutSelection } from "../catalog/checkout-link";
import { datacenterLocations } from "../catalog/locations";
import { getOfferTitle, optionLabel } from "../catalog/pricing";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const orderOptions = ["product", "plan", "offer"] as const;
const selectionOptions = [...orderOptions, "quoted"] as const;
const allocationPrefix = "allocation.";

export function isOrderUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

type OrderRequest = {
  selection: URLSearchParams;
  product: "datacenter" | "ipv6";
  allocation: Record<string, number>;
  idempotencyKey: string;
  requestFingerprint: string;
};

type OrderError = { error: string };

export function readOrderRequest(form: FormData, countrySource: "temporary" | "supplier" = "temporary"): OrderRequest | OrderError {
  if (!(form instanceof FormData)) return { error: "Reopen the checkout preview before submitting an order." };
  const [selectionValue] = form.getAll("selection");
  const [idempotencyKey] = form.getAll("idempotencyKey");
  if (form.getAll("idempotencyKey").length !== 1 || !isOrderUuid(idempotencyKey)) {
    return { error: "Reopen the checkout preview before submitting an order." };
  }
  if (form.getAll("selection").length !== 1 || typeof selectionValue !== "string" || selectionValue.length > 1024) {
    return { error: "Choose a valid Datacenter or IPv6 package." };
  }

  const selection = new URLSearchParams(selectionValue);
  const product = selection.get("product");
  if ((product !== "datacenter" && product !== "ipv6")
    || orderOptions.some((key) => selection.getAll(key).length !== 1)
    || selection.getAll("quoted").length > 1
    || (selection.has("quoted") && (!/^\d+$/.test(selection.get("quoted") ?? "") || !Number.isSafeInteger(Number(selection.get("quoted")))))
    || [...selection.keys()].some((key) => key !== "extra" && !selectionOptions.some((option) => option === key))) {
    return { error: "Choose a valid Datacenter or IPv6 package." };
  }

  const allocation: Record<string, number> = {};
  const seen = new Set<string>();
  for (const [key, value] of form) {
    if (!key.startsWith(allocationPrefix)) continue;
    const country = key.slice(allocationPrefix.length);
    if (product !== "datacenter" || seen.has(country) || !/^[a-z]{2}$/.test(country)
      || (countrySource === "temporary" && !datacenterLocations.some(({ id }) => id === country))
      || typeof value !== "string" || (value !== "" && !/^\d{1,6}$/.test(value))) {
      return { error: "Enter a whole, non-negative IP quantity for each listed Datacenter country." };
    }
    seen.add(country);
    if (Number(value) > 0) allocation[country.toUpperCase()] = Number(value);
  }

  const requestFingerprint = createHash("sha256").update(JSON.stringify([
    product, selection.get("plan"), selection.get("offer"), selection.getAll("extra").sort(), Object.entries(allocation).sort(),
  ])).digest("hex");

  return { selection, product, allocation, idempotencyKey: idempotencyKey.toLowerCase(), requestFingerprint };
}

export function validateOrderSelection<Source extends CatalogPricingSource>(request: OrderRequest, catalog: Catalog<Source>) {
  const product = catalog.getAvailableProduct(request.product);
  const selection = product && resolveCheckoutSelection(product, request.selection);
  if (!selection) return { error: "This package or its add-ons are unavailable. Return to Purchase Plans to choose another package." };

  const { variant, offer } = selection;
  const pricing = catalog.getOrderCatalogPricing(request.product, variant.id, offer.id);
  const datacenter = request.product === "datacenter";
  const durationDays = variant.fixedTermDays ?? Number(offer.choices.duration);
  const bandwidthGb = Number(datacenter ? offer.choices.bandwidth : variant.id === "speed" ? 0 : offer.choices.traffic);
  const ipQuantity = datacenter ? Number(offer.choices.ips) : null;
  const variantSupported = datacenter ? variant.id === "datacenter"
    : (variant.id === "traffic" && bandwidthGb > 0) || (variant.id === "speed" && Number(offer.choices.speed) > 0);
  if (!pricing || !variantSupported || !Number.isSafeInteger(durationDays) || durationDays < 1 || !Number.isSafeInteger(bandwidthGb) || bandwidthGb < 0
    || (ipQuantity !== null && (!Number.isSafeInteger(ipQuantity) || ipQuantity < 1))) {
    return { error: "This package cannot be ordered. Choose another package." };
  }

  if (ipQuantity !== null && Object.values(request.allocation).reduce((sum, count) => sum + count, 0) !== ipQuantity) {
    return { error: `Allocate exactly ${ipQuantity.toLocaleString("en-US")} IPs across the listed countries.` };
  }

  return { selection, pricing, durationDays, bandwidthGb, ipQuantity };
}

export function validateOrderRequest(request: OrderRequest, catalog: Catalog) {
  const validated = validateOrderSelection(request, catalog);
  if (!validated.selection) return { error: validated.error };
  const { selection: { variant, offer, quote }, pricing, durationDays, bandwidthGb, ipQuantity } = validated;
  const datacenter = request.product === "datacenter";
  const options = variant.groups.map((group) => ({
    id: group.id, label: group.label, selection: optionLabel(group, offer), value: offer.choices[group.id],
  }));
  const packageName = datacenter ? options.map(({ selection }) => selection).join(" · ")
    : variant.id === "speed"
      ? `${optionLabel(variant.groups[0], offer)} Unlimited · ${getOfferTitle(variant, offer)}`
      : getOfferTitle(variant, offer);
  const order = {
    productType: datacenter ? "DATACENTER" : "IPV6",
    packageId: offer.id,
    packageName,
    configuration: { variantId: variant.id, variantName: variant.label, options },
    durationDays,
    bandwidthGb,
    ipQuantity,
    countryAllocation: request.allocation,
    addOns: quote.extras.map(({ extra, count }) => ({ id: extra.id, label: extra.label, percent: extra.amount, count })),
    catalogBasePriceCents: pricing.catalogBasePriceCents,
    markupPercent: pricing.markupPercent,
    sellingPriceCents: quote.totalCents,
    currency: "USD",
    status: "TEST",
    pricingSource: pricing.pricingSource,
  } as const;

  if (request.selection.has("quoted") && request.selection.get("quoted") !== String(order.sellingPriceCents)) {
    return { error: "The quoted price has changed. Reopen checkout and confirm the current total." };
  }

  return { order };
}

export type TestOrder = NonNullable<ReturnType<typeof validateOrderRequest>["order"]>;
