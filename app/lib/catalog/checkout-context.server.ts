import "server-only";

import { getAvailableProduct } from "./catalog.server";
import { resolveCheckoutSelection, selectionQuery } from "./checkout-link";
import { products } from "./products";

export function getCheckoutContext(query: URLSearchParams) {
  const catalogProduct = getAvailableProduct(query.get("product"));
  if (!catalogProduct) return null;

  const { id } = catalogProduct;
  const selection = resolveCheckoutSelection(catalogProduct, query);
  if (!selection) return null;

  const { variant, offer, extras, location } = selection;
  const canonicalQuery = selectionQuery(id, variant.id, offer.id, extras, location);
  return { id, product: products[id], selection, query: canonicalQuery };
}
