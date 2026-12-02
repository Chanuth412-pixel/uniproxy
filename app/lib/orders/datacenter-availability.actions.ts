"use server";

import { getCheckoutContext } from "../catalog/checkout-context.server";
import { pricingCatalog } from "../catalog/catalog.server";
import type { Catalog, CatalogPricingSource } from "../catalog/catalog.server";
import { readCatalogSource } from "../catalog/catalog-source.server";
import { getSupplierCatalogForCheckout } from "../supplier/catalog-provider.server";
import { validateDatacenterCheckoutAvailability } from "./datacenter-checkout.server";
import { readOrderRequest } from "./order-request";

export type DatacenterAvailabilityState = { ok: boolean; message: string } | null;

async function validateAvailability<Source extends CatalogPricingSource>(
  form: FormData,
  request: Exclude<ReturnType<typeof readOrderRequest>, { error: string }>,
  catalog: Catalog<Source>,
  source: "temporary" | "catproxies",
): Promise<DatacenterAvailabilityState> {
  const context = getCheckoutContext(request.selection, catalog, source);
  if (!context) return { ok: false, message: "This package is no longer available. Return to pricing and choose another." };
  if (context.quoteNeedsConfirmation) {
    return { ok: false, message: "The quote changed. Refresh the checkout preview and confirm the current price first." };
  }

  const result = await validateDatacenterCheckoutAvailability(form, catalog);
  return result.ok
    ? { ok: true, message: "Available now. Stock is not reserved and may change before an order." }
    : { ok: false, message: result.error };
}

export async function checkDatacenterAvailability(
  _previousState: DatacenterAvailabilityState,
  form: FormData,
): Promise<DatacenterAvailabilityState> {
  const source = readCatalogSource();

  const request = readOrderRequest(form, "supplier");
  if ("error" in request) return { ok: false, message: request.error };

  if (source === "temporary") return validateAvailability(form, request, pricingCatalog, source);

  const result = await getSupplierCatalogForCheckout();
  if (!result.catalog) {
    return { ok: false, message: "The live catalog is unavailable or stale. Refresh the preview and try again." };
  }
  return validateAvailability(form, request, result.catalog, source);
}
