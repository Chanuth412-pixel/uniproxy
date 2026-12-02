import "server-only";

import type { Location } from "../catalog/types";
import { getCatProxiesDatacenterCountries, type CatProxiesDatacenterAvailability } from "./catproxies.server";

let snapshot: { availability: CatProxiesDatacenterAvailability; refreshedAtMs: number } | null = null;
let lastAttemptAtMs: number | null = null;
let inFlightRefresh: Promise<void> | null = null;

function isFresh(timestampMs: number, intervalMs: number) {
  const ageMs = Date.now() - timestampMs;
  return ageMs >= 0 && ageMs < intervalMs;
}

async function refresh() {
  let availability: CatProxiesDatacenterAvailability;
  try {
    availability = await getCatProxiesDatacenterCountries();
  } catch {
    // Preserve the last validated snapshot. Its expiry still applies.
    lastAttemptAtMs = Date.now();
    return;
  }
  lastAttemptAtMs = Date.now();
  snapshot = { availability, refreshedAtMs: lastAttemptAtMs };
}

export async function getDatacenterCountryStock() {
  const intervalMs = Number(process.env.CATPROXIES_DATACENTER_STOCK_REFRESH_INTERVAL_MS?.trim() || 30_000);
  const validInterval = Number.isSafeInteger(intervalMs) && intervalMs > 0;
  if (validInterval) {
    if (!inFlightRefresh && (lastAttemptAtMs === null || !isFresh(lastAttemptAtMs, intervalMs))) {
      inFlightRefresh = refresh().finally(() => { inFlightRefresh = null; });
    }
    if (inFlightRefresh) await inFlightRefresh;
  }

  const availability = snapshot && validInterval && isFresh(snapshot.refreshedAtMs, intervalMs)
    ? structuredClone(snapshot.availability)
    : null;
  const locations: Location[] = availability?.countries.map(({ code, name }) => ({
    id: code.toLowerCase(), label: name,
  })) ?? [];
  return { availability, locations, lastSuccessfulRefreshAtMs: snapshot?.refreshedAtMs ?? null };
}

export type DatacenterStockCheck = { ok: true } | {
  ok: false;
  code: "invalid_allocation" | "stock_unavailable" | "unsupported_country" | "insufficient_stock";
  error: string;
};

// Checks the normalized positive allocations against a point-in-time stock snapshot.
export async function checkDatacenterCountryStock(allocation: Readonly<Record<string, number>>): Promise<DatacenterStockCheck> {
  const requested = Object.entries(allocation);
  if (requested.length === 0 || requested.some(([, quantity]) => !Number.isSafeInteger(quantity) || quantity < 1)) {
    return { ok: false, code: "invalid_allocation", error: "Enter a positive whole IP quantity for each selected Datacenter country." };
  }

  const { availability } = await getDatacenterCountryStock();
  if (!availability) {
    return { ok: false, code: "stock_unavailable", error: "Datacenter availability is temporarily unavailable. Try again shortly." };
  }

  const stock = new Map<string, number>(availability.countries.map(({ code, available }) => [code, available]));
  for (const [code, quantity] of requested) {
    const available = stock.get(code);
    if (available === undefined) {
      return { ok: false, code: "unsupported_country", error: "A selected Datacenter country is no longer available. Choose another country." };
    }
    if (quantity > available) {
      return { ok: false, code: "insufficient_stock", error: `Too few IPs are available in ${code}. Adjust your Datacenter allocation and try again.` };
    }
  }
  return { ok: true };
}
