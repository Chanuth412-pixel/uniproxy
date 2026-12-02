import "server-only";

import { pricingCatalog } from "./catalog.server";
import { resolveCheckoutSelection, selectionQuery } from "./checkout-link";
import { products } from "./products";
import type { PublicProduct } from "./types";

type CheckoutCatalog = { getAvailableProduct(id: string | null): PublicProduct | undefined };

export function getCheckoutContext(
  query: URLSearchParams,
  catalog: CheckoutCatalog = pricingCatalog,
  source: "temporary" | "catproxies" = "temporary",
) {
  const catalogProduct = catalog.getAvailableProduct(query.get("product"));
  if (!catalogProduct) return null;

  const { id } = catalogProduct;
  const selection = resolveCheckoutSelection(catalogProduct, query);
  if (!selection) return null;

  const { variant, offer, extras, location } = selection;
  const canonicalQuery = selectionQuery(id, variant.id, offer.id, extras, location, selection.quote.totalCents);
  const quotedTotal = query.get("quoted") || null;
  return {
    id,
    product: products[id],
    selection,
    query: canonicalQuery,
    source,
    quoteNeedsConfirmation: source === "catproxies"
      ? quotedTotal !== String(selection.quote.totalCents)
      : quotedTotal !== null && quotedTotal !== String(selection.quote.totalCents),
    quotedTotal,
  };
}
