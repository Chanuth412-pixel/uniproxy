import "server-only";

const apiBaseUrl = "https://catproxies.com/api/v1/public";
const defaultTimeoutMs = 10_000;
const maxStorePageSize = 100;
const maxStorePages = 100;
const datacenterCountryCodes = ["US", "CA", "DE", "GB", "NL"] as const;
const errorMessages = {
  configuration: "CatProxies API configuration is missing or invalid.",
  timeout: "The CatProxies request timed out.",
  network: "Could not communicate with CatProxies.",
  authentication: "CatProxies denied API access.",
  rate_limit: "The CatProxies API rate limit was reached.",
  supplier_error: "The CatProxies API is temporarily unavailable.",
  request_failed: "The CatProxies API rejected the request.",
  invalid_request: "The CatProxies request parameters are invalid.",
  invalid_response: "The CatProxies API returned an invalid response.",
  pagination_limit: "The CatProxies store exceeded the pagination limit.",
} as const;

export class CatProxiesError extends Error {
  constructor(readonly code: keyof typeof errorMessages, readonly status?: number) {
    super(errorMessages[code]);
    this.name = "CatProxiesError";
  }
}

export type CatProxiesAccount = {
  rateLimits: {
    requestsPerHour: number;
    requestsUsed: number;
    requestsRemaining: number;
    resetAt: string;
  };
};

export type CatProxiesStoreQuery = {
  page?: number;
  pageSize?: number;
  proxyType?: string;
};

export type CatProxiesPackage = {
  packageId: string;
  title: string;
  proxyType: string;
  resellerPrice: number;
  bandwidth: number | string | null;
  ips: number | null;
  speed: number | null;
  days: number;
  hidden?: boolean;
};

type StoreField = keyof CatProxiesPackage | "product" | "response envelope" | "products" | "pagination";

export function describeBandwidth(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "missing";
  if (isNonnegativeNumber(value)) return value === 0 ? "numeric zero" : "positive number";
  if (typeof value !== "string") return "unexpected type or number";
  if (/^unlimited$/i.test(value.trim())) return "text marker for unlimited";
  if (isBandwidth(value)) return Number(value) === 0 ? "string zero" : "positive numeric string";
  return "other text";
}

export function hasDatacenterUnlimitedTitle(product: { proxyType: unknown; title: unknown }) {
  return product.proxyType === "DatacenterP" && typeof product.title === "string" && /\bunlimited\b/i.test(product.title);
}

export class CatProxiesStoreResponseError extends CatProxiesError {
  constructor(readonly field: StoreField, readonly unlimitedBandwidthShape?: string, readonly bandwidthShape?: string) {
    super("invalid_response");
  }
}

export type CatProxiesStorePage = {
  payload: { products: CatProxiesPackage[]; totalProducts: number };
  pagination: { page: number; pageSize: number; totalPages: number; hasMore: boolean };
};

type DatacenterCountryCode = typeof datacenterCountryCodes[number];

export type CatProxiesDatacenterAvailability = {
  countries: { code: DatacenterCountryCode; name: string; available: number }[];
  allowedCountryCodes: DatacenterCountryCode[];
};

function requestConfiguration() {
  const apiKey = process.env.CATPROXIES_API_KEY?.trim();
  const timeoutMs = Number(process.env.CATPROXIES_REQUEST_TIMEOUT_MS?.trim() || defaultTimeoutMs);
  if (!apiKey || !/^cp_[0-9a-fA-F]{64}$/.test(apiKey)
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new CatProxiesError("configuration");
  }
  return { apiKey, timeoutMs };
}

function httpError(status: number) {
  if (status === 401 || status === 403) return new CatProxiesError("authentication", status);
  if (status === 429) return new CatProxiesError("rate_limit", status);
  if (status >= 500) return new CatProxiesError("supplier_error", status);
  return new CatProxiesError("request_failed", status);
}

async function getJson(path: `/${string}`): Promise<unknown> {
  const { apiKey, timeoutMs } = requestConfiguration();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (!response.ok) {
      // Error bodies can contain private supplier data.
      void response.body?.cancel().catch(() => {});
      throw httpError(response.status);
    }

    return await response.json();
  } catch (error) {
    if (error instanceof CatProxiesError) throw error;
    if (controller.signal.aborted) throw new CatProxiesError("timeout");
    if (error instanceof SyntaxError) throw new CatProxiesError("invalid_response");
    throw new CatProxiesError("network");
  } finally {
    clearTimeout(timeout);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonnegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function hasSuccessPayload(response: unknown): response is Record<string, unknown> & { payload: Record<string, unknown> } {
  return isRecord(response) && response.type === "response"
    && isNonemptyString(response.message) && isRecord(response.payload);
}

function isBandwidth(value: unknown): value is CatProxiesPackage["bandwidth"] {
  // CatProxies documents bandwidth "0" for unlimited IPv6 plans.
  return value === null || isNonnegativeNumber(value)
    || (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) && isNonnegativeNumber(Number(value)));
}

function readPackage(product: unknown, filter?: string): CatProxiesPackage {
  if (!isRecord(product)) throw new CatProxiesStoreResponseError("product");
  const { packageId, title, proxyType, resellerPrice, bandwidth, ips, speed, days, hidden } = product;
  const unlimitedBandwidthShape = hasDatacenterUnlimitedTitle({ proxyType, title }) ? describeBandwidth(bandwidth) : undefined;
  if (!isNonemptyString(packageId)) throw new CatProxiesStoreResponseError("packageId", unlimitedBandwidthShape);
  if (!isNonemptyString(title)) throw new CatProxiesStoreResponseError("title", unlimitedBandwidthShape);
  if (!isNonemptyString(proxyType) || (filter !== undefined && proxyType !== filter)) {
    throw new CatProxiesStoreResponseError("proxyType", unlimitedBandwidthShape);
  }
  if (!isNonnegativeNumber(resellerPrice)) throw new CatProxiesStoreResponseError("resellerPrice", unlimitedBandwidthShape);
  if (!isBandwidth(bandwidth)) throw new CatProxiesStoreResponseError("bandwidth", unlimitedBandwidthShape, describeBandwidth(bandwidth));
  if (ips !== null && !isNonnegativeInteger(ips)) throw new CatProxiesStoreResponseError("ips", unlimitedBandwidthShape);
  if (speed !== null && !isNonnegativeNumber(speed)) throw new CatProxiesStoreResponseError("speed", unlimitedBandwidthShape);
  if (!isNonnegativeInteger(days)) throw new CatProxiesStoreResponseError("days", unlimitedBandwidthShape);
  if (hidden !== undefined && typeof hidden !== "boolean") throw new CatProxiesStoreResponseError("hidden", unlimitedBandwidthShape);
  return { packageId, title, proxyType, resellerPrice, bandwidth, ips, speed, days, ...(hidden === undefined ? {} : { hidden }) };
}

export async function getCatProxiesAccount(): Promise<CatProxiesAccount> {
  const response = await getJson("/account");
  if (!isRecord(response) || !isRecord(response.rateLimits)) {
    throw new CatProxiesError("invalid_response");
  }

  const { requestsPerHour, requestsUsed, requestsRemaining, resetAt } = response.rateLimits;
  if (!isNonnegativeInteger(requestsPerHour) || !isNonnegativeInteger(requestsUsed) || !isNonnegativeInteger(requestsRemaining)
    || typeof resetAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(resetAt)
    || !Number.isFinite(Date.parse(resetAt))) {
    throw new CatProxiesError("invalid_response");
  }

  return { rateLimits: { requestsPerHour, requestsUsed, requestsRemaining, resetAt } };
}

export async function getCatProxiesStorePage({ page = 1, pageSize = 20, proxyType }: CatProxiesStoreQuery = {}): Promise<CatProxiesStorePage> {
  if (!isNonnegativeInteger(page) || page < 1 || !isNonnegativeInteger(pageSize) || pageSize < 1 || pageSize > maxStorePageSize
    || (proxyType !== undefined && !isNonemptyString(proxyType))) {
    throw new CatProxiesError("invalid_request");
  }

  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (proxyType !== undefined) query.set("proxyType", proxyType);

  const response = await getJson(`/store?${query}`);
  if (!hasSuccessPayload(response)) throw new CatProxiesStoreResponseError("response envelope");
  if (!isRecord(response.pagination)) throw new CatProxiesStoreResponseError("pagination");

  const { products, totalProducts } = response.payload;
  const { page: returnedPage, pageSize: returnedPageSize, totalPages, hasMore } = response.pagination;
  if (!Array.isArray(products)) throw new CatProxiesStoreResponseError("products");
  if (!isNonnegativeInteger(totalProducts) || products.length > pageSize || products.length > totalProducts
    || returnedPage !== page || returnedPageSize !== pageSize || !isNonnegativeInteger(totalPages) || typeof hasMore !== "boolean"
    || hasMore !== (page < totalPages) || (totalPages === 0 && totalProducts > 0)
    || (page > totalPages && products.length > 0)) {
    throw new CatProxiesStoreResponseError("pagination");
  }

  return {
    payload: { products: products.map((product: unknown) => readPackage(product, proxyType)), totalProducts },
    pagination: { page, pageSize, totalPages, hasMore },
  };
}

export async function getAllCatProxiesPackages(
  { pageSize = maxStorePageSize, proxyType }: Omit<CatProxiesStoreQuery, "page"> = {},
): Promise<CatProxiesPackage[]> {
  const products: CatProxiesPackage[] = [];
  let expectedTotalProducts: number | undefined;
  let expectedTotalPages: number | undefined;
  for (let page = 1; page <= maxStorePages; page += 1) {
    const { payload, pagination } = await getCatProxiesStorePage({ page, pageSize, proxyType });
    if (pagination.totalPages > maxStorePages) break;
    expectedTotalProducts ??= payload.totalProducts;
    expectedTotalPages ??= pagination.totalPages;
    if (payload.totalProducts !== expectedTotalProducts || pagination.totalPages !== expectedTotalPages) {
      throw new CatProxiesStoreResponseError("pagination");
    }
    products.push(...payload.products);
    if (products.length > expectedTotalProducts) throw new CatProxiesStoreResponseError("pagination");
    if (!pagination.hasMore) {
      if (products.length !== expectedTotalProducts) throw new CatProxiesStoreResponseError("pagination");
      return products;
    }
  }
  throw new CatProxiesError("pagination_limit");
}

function isDatacenterCountryCode(value: unknown): value is DatacenterCountryCode {
  return datacenterCountryCodes.some((code) => code === value);
}

export async function getCatProxiesDatacenterCountries(): Promise<CatProxiesDatacenterAvailability> {
  const response = await getJson("/datacenterp-countries");
  if (!hasSuccessPayload(response)) throw new CatProxiesError("invalid_response");

  const { countries, allowedCountryCodes } = response.payload;
  if (!Array.isArray(countries) || !Array.isArray(allowedCountryCodes) || !allowedCountryCodes.every(isDatacenterCountryCode)) {
    throw new CatProxiesError("invalid_response");
  }

  const remainingCodes = new Set(allowedCountryCodes);
  if (remainingCodes.size !== allowedCountryCodes.length) throw new CatProxiesError("invalid_response");
  const availability = countries.map((country: unknown) => {
    if (!isRecord(country)) throw new CatProxiesError("invalid_response");
    const { code, name, available } = country;
    if (!isDatacenterCountryCode(code) || !isNonemptyString(name) || !isNonnegativeInteger(available)
      || !remainingCodes.delete(code)) {
      throw new CatProxiesError("invalid_response");
    }
    return { code, name, available };
  });

  return { countries: availability, allowedCountryCodes };
}
