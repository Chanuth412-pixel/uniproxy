import "server-only";

import type { Catalog, CatalogPricingSource } from "../catalog/catalog.server";
import { checkDatacenterCountryStock, type DatacenterStockCheck } from "../supplier/datacenter-stock.server";
import { readOrderRequest, validateOrderSelection } from "./order-request";

type DatacenterCheckoutCheck = DatacenterStockCheck | { ok: false; code: "invalid_checkout"; error: string };

// Preview allocations are checked against the selected fresh catalog and current stock snapshot.
export async function validateDatacenterCheckoutAvailability<Source extends CatalogPricingSource>(
  form: FormData, catalog: Catalog<Source>,
): Promise<DatacenterCheckoutCheck> {
  const request = readOrderRequest(form, "supplier");
  if ("error" in request) return { ok: false, code: "invalid_checkout", error: request.error };
  if (request.product !== "datacenter") {
    return { ok: false, code: "invalid_checkout", error: "Choose a Datacenter package." };
  }

  const validated = validateOrderSelection(request, catalog);
  if (!validated.selection) return { ok: false, code: "invalid_checkout", error: validated.error };

  return checkDatacenterCountryStock(request.allocation);
}
