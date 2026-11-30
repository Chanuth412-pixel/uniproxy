import "server-only";

import { mapCatProxiesCatalog } from "./catalog-mapping.server";
import { CatProxiesError, getAllCatProxiesPackages } from "./catproxies.server";

type SupplierCatalog = ReturnType<typeof mapCatProxiesCatalog>;
type CatalogPolicy = { refreshIntervalMs: number; maxAgeMs: number };
type Freshness = "unavailable" | "fresh" | "stale" | "expired";
type RefreshFailure = {
  code: CatProxiesError["code"] | "invalid_catalog" | "refresh_failed";
  failedAtMs: number;
  status?: number;
};

// Retained for the lifetime of this server instance. Reads trigger refreshes when due.
let snapshot: { catalog: SupplierCatalog; refreshedAtMs: number } | null = null;
let lastRefreshFailure: RefreshFailure | null = null;
let inFlightRefresh: Promise<void> | null = null;

function readPolicy(): CatalogPolicy {
  const refreshIntervalMs = Number(process.env.CATPROXIES_CATALOG_REFRESH_INTERVAL_MS?.trim() || 300_000);
  const maxAgeMs = Number(process.env.CATPROXIES_CATALOG_MAX_AGE_MS?.trim() || 1_800_000);
  if (!Number.isSafeInteger(refreshIntervalMs) || refreshIntervalMs < 1
    || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < refreshIntervalMs) {
    throw new Error("CatProxies catalog intervals must be positive whole milliseconds with maximum age at least the refresh interval.");
  }
  return { refreshIntervalMs, maxAgeMs };
}

function recordSupplierFailure(error: unknown) {
  // Keep only the client's predefined failure code and optional HTTP status.
  const failedAtMs = Date.now();
  lastRefreshFailure = error instanceof CatProxiesError
    ? { code: error.code, failedAtMs, status: error.status }
    : { code: "refresh_failed", failedAtMs };
}

async function refresh() {
  // Wait for both requests to settle even after a failure so callers still join the same refresh.
  const [datacenter, ipv6] = await Promise.allSettled([
    getAllCatProxiesPackages({ proxyType: "DatacenterP" }),
    getAllCatProxiesPackages({ proxyType: "Ipv6p" }),
  ]);
  if (datacenter.status === "rejected") return recordSupplierFailure(datacenter.reason);
  if (ipv6.status === "rejected") return recordSupplierFailure(ipv6.reason);

  try {
    const catalog = mapCatProxiesCatalog([...datacenter.value, ...ipv6.value]);
    snapshot = { catalog, refreshedAtMs: Date.now() };
    lastRefreshFailure = null;
  } catch {
    lastRefreshFailure = { code: "invalid_catalog", failedAtMs: Date.now() };
  }
}

async function refreshIfDue({ refreshIntervalMs }: CatalogPolicy) {
  if (inFlightRefresh) return inFlightRefresh;
  const lastAttemptAtMs = lastRefreshFailure?.failedAtMs ?? snapshot?.refreshedAtMs;
  if (lastAttemptAtMs !== undefined && Date.now() - lastAttemptAtMs < refreshIntervalMs) return;

  inFlightRefresh = refresh().finally(() => { inFlightRefresh = null; });
  return inFlightRefresh;
}

function readStatus({ refreshIntervalMs, maxAgeMs }: CatalogPolicy) {
  const lastSuccessfulRefreshAtMs = snapshot?.refreshedAtMs ?? null;
  const snapshotAgeMs = lastSuccessfulRefreshAtMs === null ? null : Math.max(0, Date.now() - lastSuccessfulRefreshAtMs);
  let freshness: Freshness = "unavailable";
  if (snapshotAgeMs !== null) {
    if (snapshotAgeMs >= maxAgeMs) freshness = "expired";
    else freshness = snapshotAgeMs >= refreshIntervalMs ? "stale" : "fresh";
  }
  return {
    freshness,
    lastSuccessfulRefreshAtMs,
    snapshotAgeMs,
    lastRefreshFailure: lastRefreshFailure && { ...lastRefreshFailure },
    refreshing: inFlightRefresh !== null,
  };
}

export function getSupplierCatalogStatus() {
  return readStatus(readPolicy());
}

export async function getSupplierCatalogForBrowsing() {
  const policy = readPolicy();
  await refreshIfDue(policy);
  const status = readStatus(policy);
  const products = snapshot && (status.freshness === "fresh" || status.freshness === "stale")
    ? snapshot.catalog.getPricingProducts()
    : null;
  return { ...status, products };
}

export async function getSupplierCatalogForCheckout() {
  const policy = readPolicy();
  await refreshIfDue(policy);
  const status = readStatus(policy);
  return { ...status, catalog: status.freshness === "fresh" ? snapshot?.catalog ?? null : null };
}
