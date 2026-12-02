import { readCheckoutSelection } from "./checkout-params";
import { getLocationLabels, getLocations, type LocationSelection } from "./locations";
import { calculateQuote, meetsMinimum } from "./pricing";
import { isProductAvailable } from "./product-availability";
import { productHref, type ProductId } from "./products";
import type { PublicProduct } from "./types";

export { accountHref, toCheckoutQuery, type CheckoutParameters } from "./checkout-params";
export type CheckoutPreviewPath = "/checkout-preview" | "/dashboard/buy/checkout";

export function selectionQuery(productId: ProductId, variantId: string, offerId: string,
  extras: Readonly<Record<string, number>> = {}, location?: LocationSelection, quotedTotalCents?: number) {
  const query = new URLSearchParams({ product: productId, plan: variantId, offer: offerId });
  for (const [id, count] of Object.entries(extras)) query.append("extra", `${id}:${count}`);
  if (location?.country) query.set("country", location.country);
  if (location?.city) query.set("city", location.city);
  if (location?.carrier) query.set("carrier", location.carrier);
  if (quotedTotalCents !== undefined) query.set("quoted", String(quotedTotalCents));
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

export function resolveCheckoutSelection(product: PublicProduct, source: URLSearchParams) {
  const selection = readCheckoutSelection(source);
  if (!selection || !isProductAvailable(product.id) || selection.query.get("product") !== product.id) return null;
  const { query, extras: requested } = selection;

  const variant = product.variants.find(({ id }) => id === query.get("plan"));
  const offer = variant?.offers.find(({ id }) => id === query.get("offer"));
  if (!variant || !offer || !meetsMinimum(offer.totalCents)) return null;

  const extraCount = Object.keys(requested).length;
  if (extraCount > (variant.extras?.length ?? 0)) return null;
  const quote = calculateQuote(offer, variant, requested);
  if (!meetsMinimum(quote.totalCents) || quote.extras.length !== extraCount) return null;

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
