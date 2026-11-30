import "server-only";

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

  return {
    availability: snapshot && validInterval && isFresh(snapshot.refreshedAtMs, intervalMs)
      ? structuredClone(snapshot.availability)
      : null,
    lastSuccessfulRefreshAtMs: snapshot?.refreshedAtMs ?? null,
  };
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

  const allowedCountries = new Set<string>(availability.allowedCountryCodes);
  const stock = new Map<string, number>(availability.countries.map(({ code, available }) => [code, available]));
  for (const [code, quantity] of requested) {
    if (!allowedCountries.has(code)) {
      return { ok: false, code: "unsupported_country", error: "A selected Datacenter country is no longer available. Choose another country." };
    }
    if (quantity > (stock.get(code) ?? 0)) {
      return { ok: false, code: "insufficient_stock", error: `Too few IPs are available in ${code}. Adjust your Datacenter allocation and try again.` };
    }
  }
  return { ok: true };
}
