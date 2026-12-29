import "server-only";

import { connection } from "next/server";
import { getHomepageProducts, getPricingProducts, pricingCatalog } from "./catalog.server";
import type { CatalogSource, Location } from "./types";
import { getSupplierCatalogForBrowsing, getSupplierCatalogForCheckout } from "../supplier/catalog-provider.server";
import { getDatacenterCountryStock } from "../supplier/datacenter-stock.server";
import { isCustomerTesting } from "../customer-mode.server";

export function readCatalogSource(): CatalogSource {
  if (!isCustomerTesting()) return "catproxies";
  const source = process.env.UNIPROXY_CATALOG_SOURCE?.trim() || "temporary";
  if (source !== "temporary" && source !== "catproxies") {
    throw new Error("UNIPROXY_CATALOG_SOURCE must be either temporary or catproxies.");
  }
  return source;
}

export async function getStorefrontCatalog() {
  // Catalog selection belongs to the running server, including builds staged in temporary mode.
  await connection();
  const source = readCatalogSource();
  if (source === "temporary") {
    const products = getPricingProducts();
    return { source, products, homepageProducts: getHomepageProducts(products), freshness: "fresh" as const };
  }

  const result = await getSupplierCatalogForBrowsing();
  return {
    source,
    ...result,
    homepageProducts: result.products ? getHomepageProducts(result.products) : null,
  };
}

export async function getCheckoutCatalog() {
  await connection();
  const source = readCatalogSource();
  if (source === "temporary") return { source, freshness: "fresh" as const, catalog: pricingCatalog };

  return { source, ...await getSupplierCatalogForCheckout() };
}

export async function getStorefrontDatacenterLocations(): Promise<{
  source: CatalogSource;
  locations: readonly Location[];
  available: boolean;
}> {
  const source = readCatalogSource();
  await connection();
  const { availability } = await getDatacenterCountryStock();
  return {
    source,
    locations: availability?.countries.map(({ code, name, available }) => ({
      id: code.toLowerCase(), label: name, available,
    })) ?? [],
    available: availability !== null,
  };
}
