import { getLocationLabels, getLocations, type LocationSelection } from "./locations";
import { calculateQuote, meetsMinimum } from "./pricing";
import { isProductAvailable } from "./product-availability";
import { productHref, type ProductId } from "./products";
import type { PublicProduct } from "./types";

export type CheckoutParameters = Record<string, string | string[] | undefined>;
export type AccountPath = "/login" | "/register" | "/forgot-password";
export type CheckoutPreviewPath = "/checkout-preview" | "/dashboard/buy/checkout";

const selectionKeys = ["product", "plan", "offer", "country", "city", "carrier", "extra"] as const;

export function accountHref(path: AccountPath, source?: Pick<URLSearchParams, "getAll">) {
  if (!source) return path;

  const query = new URLSearchParams();
  for (const key of selectionKeys) {
    for (const value of source.getAll(key)) query.append(key, value);
  }
  return query.getAll("product").length === 1 && isProductAvailable(query.get("product")) ? `${path}?${query}` : path;
}

export function toCheckoutQuery(parameters: CheckoutParameters) {
  const query = new URLSearchParams();
  for (const [key, values] of Object.entries(parameters)) {
    if (typeof values === "string") query.append(key, values);
    else values?.forEach((value) => query.append(key, value));
  }
  return query;
}

export function selectionQuery(productId: ProductId, variantId: string, offerId: string,
  extras: Readonly<Record<string, number>> = {}, location?: LocationSelection) {
  const query = new URLSearchParams({ product: productId, plan: variantId, offer: offerId });
  for (const [id, count] of Object.entries(extras)) query.append("extra", `${id}:${count}`);
  if (location?.country) query.set("country", location.country);
  if (location?.city) query.set("city", location.city);
  if (location?.carrier) query.set("carrier", location.carrier);
  return query;
}

export function checkoutHref(...selection: Parameters<typeof selectionQuery>) {
  return checkoutHrefAt("/checkout-preview", ...selection);
}

export function checkoutHrefAt(path: CheckoutPreviewPath, ...selection: Parameters<typeof selectionQuery>) {
  return `${path}?${selectionQuery(...selection)}`;
}

export function editSelectionHref(...selection: Parameters<typeof selectionQuery>) {
  const id = selection[0];
  const destination = id === "dedicated" ? "/pricing" : productHref(id);
  const section = id === "dedicated" ? "dedicated" : "pricing";
  return `${destination}?${selectionQuery(...selection)}#${section}`;
}

export function resolveCheckoutSelection(product: PublicProduct, query: URLSearchParams) {
  if (!isProductAvailable(product.id)
    || query.get("product") !== product.id
    || selectionKeys.some((key) => key !== "extra" && query.getAll(key).length > 1)) return null;

  const variant = product.variants.find(({ id }) => id === query.get("plan"));
  const offer = variant?.offers.find(({ id }) => id === query.get("offer"));
  if (!variant || !offer || !meetsMinimum(offer.totalCents)) return null;

  const requested: Record<string, number> = Object.create(null);
  const entries = query.getAll("extra");
  if (entries.length > (variant.extras?.length ?? 0)) return null;
  for (const entry of entries) {
    const match = /^([a-z-]+):([1-9][0-9]*)$/.exec(entry);
    if (!match || Object.hasOwn(requested, match[1])) return null;
    requested[match[1]] = Number(match[2]);
  }

  const quote = calculateQuote(offer, variant, requested);
  if (!meetsMinimum(quote.totalCents) || quote.extras.length !== entries.length) return null;

  const location = { country: query.get("country") ?? "", city: query.get("city") ?? "", carrier: query.get("carrier") ?? "" };
  const labels = getLocationLabels(getLocations(variant), location, Boolean(requested.carrier));
  if ((location.country || variant.locations === "dedicated") && !labels.country
    || location.city && !labels.city
    || location.carrier && !labels.carrier) return null;

  return {
    variant,
    offer,
    location,
    labels,
    quote,
    extras: Object.fromEntries(quote.extras.map(({ extra, count }) => [extra.id, count])),
  };
}

export type CheckoutSelection = NonNullable<ReturnType<typeof resolveCheckoutSelection>>;
