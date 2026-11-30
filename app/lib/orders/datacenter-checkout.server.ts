import "server-only";

import type { Catalog } from "../catalog/catalog.server";
import { checkDatacenterCountryStock, type DatacenterStockCheck } from "../supplier/datacenter-stock.server";
import { readOrderRequest, validateOrderSelection } from "./order-request";

type DatacenterCheckoutCheck = DatacenterStockCheck | { ok: false; code: "invalid_checkout"; error: string };

// Future live checkout supplies the catalog from getSupplierCatalogForCheckout.
export async function validateDatacenterCheckoutAvailability(
  form: FormData, catalog: Catalog<"CATPROXIES_STORE">,
): Promise<DatacenterCheckoutCheck> {
  const request = readOrderRequest(form);
  if ("error" in request) return { ok: false, code: "invalid_checkout", error: request.error };
  if (request.product !== "datacenter") {
    return { ok: false, code: "invalid_checkout", error: "Choose a Datacenter package." };
  }

  const validated = validateOrderSelection(request, catalog);
  if (!validated.selection) return { ok: false, code: "invalid_checkout", error: validated.error };

  return checkDatacenterCountryStock(request.allocation);
}
