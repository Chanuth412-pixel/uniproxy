import "server-only";

import { readBoundedUtf8 } from "../http/body.server";

const apiBaseUrl = "https://catproxies.com/api/v1/user";
const defaultTimeoutMs = 10_000;
const maxPackagePageSize = 100;
const maxPackagePages = 100;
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
  pagination_limit: "The CatProxies catalog exceeded the pagination limit.",
} as const;

export class CatProxiesError extends Error {
  constructor(readonly code: keyof typeof errorMessages, readonly status?: number) {
    super(errorMessages[code]);
    this.name = "CatProxiesError";
  }
}

type CatProxiesAccount = {
  rateLimits: { requestsPerHour: number };
};

type CatProxiesProduct = "DatacenterP" | "Ipv6p";

type CatProxiesPackagesQuery = {
  page?: number;
  pageSize?: number;
  proxyType: CatProxiesProduct;
};

export type CatProxiesPackage = {
  id: string;
  title: string;
  proxyType: CatProxiesProduct;
  price: number;
  bandwidth: unknown;
  ips: number | null;
  speed: number | null;
  days: number;
  hidden: boolean;
};

type PackageField = keyof CatProxiesPackage | "package" | "response envelope" | "packages" | "pagination";

export function describeBandwidth(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "missing";
  if (isNonnegativeNumber(value)) return value === 0 ? "numeric zero" : "positive number";
  if (typeof value !== "string") return "unexpected type or number";
  if (/^unlimited$/i.test(value.trim())) return "text marker for unlimited";
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value) === 0 ? "string zero" : "positive numeric string";
  return "other text";
}

export function hasDatacenterUnlimitedTitle(product: { proxyType: unknown; title: unknown }) {
  return product.proxyType === "DatacenterP" && typeof product.title === "string" && /\bunlimited\b/i.test(product.title);
}

export class CatProxiesPackagesResponseError extends CatProxiesError {
  constructor(readonly field: PackageField, readonly unlimitedBandwidthShape?: string, readonly bandwidthShape?: string) {
    super("invalid_response");
  }
}

type CatProxiesPackagesPage = {
  packages: CatProxiesPackage[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
};

export type CatProxiesDatacenterAvailability = {
  countries: { code: string; name: string; available: number }[];
  allowedCountryCodes: string[];
};

function requestConfiguration() {
  const apiKey = process.env.CATPROXIES_API_KEY?.trim();
  const timeoutMs = Number(process.env.CATPROXIES_REQUEST_TIMEOUT_MS?.trim() || defaultTimeoutMs);
  if (!apiKey || !/^cp_[A-Za-z0-9._~+/-]+=*$/.test(apiKey)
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

    return JSON.parse(await readBoundedUtf8(response, 1024 * 1024, controller.signal));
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

function hasSuccessPayload(response: unknown): response is Record<string, unknown> {
  return isRecord(response) && response.type === "response" && isNonemptyString(response.message);
}

function readPackage(product: unknown, proxyType: CatProxiesProduct): CatProxiesPackage {
  if (!isRecord(product)) throw new CatProxiesPackagesResponseError("package");
  const { id, title, proxyType: responseProxyType, price, bandwidth, ips, speed, days, hidden } = product;
  const unlimitedBandwidthShape = hasDatacenterUnlimitedTitle({ proxyType: responseProxyType, title })
    ? describeBandwidth(bandwidth)
    : undefined;
  if (!isNonemptyString(id)) throw new CatProxiesPackagesResponseError("id", unlimitedBandwidthShape);
  if (!isNonemptyString(title)) throw new CatProxiesPackagesResponseError("title", unlimitedBandwidthShape);
  if (responseProxyType !== proxyType) throw new CatProxiesPackagesResponseError("proxyType", unlimitedBandwidthShape);
  if (!isNonnegativeNumber(price)) throw new CatProxiesPackagesResponseError("price", unlimitedBandwidthShape);
  if (ips !== null && !isNonnegativeInteger(ips)) throw new CatProxiesPackagesResponseError("ips", unlimitedBandwidthShape);
  if (speed !== null && !isNonnegativeNumber(speed)) throw new CatProxiesPackagesResponseError("speed", unlimitedBandwidthShape);
  // A speed cap identifies an unlimited IPv6 plan without interpreting its bandwidth field.
  if (!(proxyType === "Ipv6p" && speed !== null && speed > 0) && !isNonnegativeNumber(bandwidth)) {
    throw new CatProxiesPackagesResponseError("bandwidth", unlimitedBandwidthShape, describeBandwidth(bandwidth));
  }
  if (!isNonnegativeInteger(days)) throw new CatProxiesPackagesResponseError("days", unlimitedBandwidthShape);
  if (typeof hidden !== "boolean") throw new CatProxiesPackagesResponseError("hidden", unlimitedBandwidthShape);
  return { id, title, proxyType, price, bandwidth, ips, speed, days, hidden };
}

export async function getCatProxiesAccount(): Promise<CatProxiesAccount> {
  const response = await getJson("/account");
  if (!hasSuccessPayload(response) || !isRecord(response.payload)) {
    throw new CatProxiesError("invalid_response");
  }

  const { rateLimits, balance, currency, pricing, totalOrders, activeOrders } = response.payload;
  if (!isRecord(rateLimits) || !isNonnegativeInteger(rateLimits.requestsPerHour) || rateLimits.requestsPerHour < 1
    || !isNonnegativeNumber(balance) || currency !== "USD" || pricing !== "retail"
    || !isNonnegativeInteger(totalOrders) || !isNonnegativeInteger(activeOrders) || activeOrders > totalOrders) {
    throw new CatProxiesError("invalid_response");
  }

  return { rateLimits: { requestsPerHour: rateLimits.requestsPerHour } };
}

export async function getCatProxiesPackagesPage(
  { page = 1, pageSize = 50, proxyType }: CatProxiesPackagesQuery,
): Promise<CatProxiesPackagesPage> {
  if (!isNonnegativeInteger(page) || page < 1 || !isNonnegativeInteger(pageSize) || pageSize < 1 || pageSize > maxPackagePageSize
    || (proxyType !== "DatacenterP" && proxyType !== "Ipv6p")) {
    throw new CatProxiesError("invalid_request");
  }

  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), proxyType });
  const response = await getJson(`/packages?${query}`);
  if (!hasSuccessPayload(response) || !isRecord(response.payload)) throw new CatProxiesPackagesResponseError("response envelope");
  if (!isRecord(response.pagination)) throw new CatProxiesPackagesResponseError("pagination");

  const { packages } = response.payload;
  const { page: returnedPage, pageSize: returnedPageSize, Total: total, Pages: pages } = response.pagination;
  if (!Array.isArray(packages)) throw new CatProxiesPackagesResponseError("packages");
  if (returnedPage !== page || !isNonnegativeInteger(returnedPageSize) || returnedPageSize < 1 || returnedPageSize > pageSize
    || !isNonnegativeInteger(total) || !isNonnegativeInteger(pages)
    || (pages !== Math.ceil(total / returnedPageSize) && !(total === 0 && pages === 1))
    || packages.length !== Math.min(returnedPageSize, Math.max(0, total - (page - 1) * returnedPageSize))) {
    throw new CatProxiesPackagesResponseError("pagination");
  }

  return {
    packages: packages.map((product: unknown) => readPackage(product, proxyType)),
    pagination: { page, pageSize: returnedPageSize, total, pages },
  };
}

export async function getAllCatProxiesPackages(
  { pageSize, proxyType }: Omit<CatProxiesPackagesQuery, "page">,
): Promise<CatProxiesPackage[]> {
  const { packages, pagination: expected } = await getCatProxiesPackagesPage({ pageSize, proxyType });
  if (expected.pages > maxPackagePages) throw new CatProxiesError("pagination_limit");

  for (let page = 2; page <= expected.pages; page += 1) {
    const next = await getCatProxiesPackagesPage({ page, pageSize: expected.pageSize, proxyType });
    const { pagination } = next;
    if (pagination.total !== expected.total || pagination.pages !== expected.pages || pagination.pageSize !== expected.pageSize) {
      throw new CatProxiesPackagesResponseError("pagination");
    }
    packages.push(...next.packages);
  }
  return packages;
}

export async function getCatProxiesDatacenterCountries(): Promise<CatProxiesDatacenterAvailability> {
  const response = await getJson("/packages/datacenterp-countries");
  // The stock array is unpaginated. The supplier may include an empty pagination object.
  if (!hasSuccessPayload(response) || !Array.isArray(response.payload)) {
    throw new CatProxiesError("invalid_response");
  }

  const countryCodes = new Set<string>();
  const countries = response.payload.map((country: unknown) => {
    if (!isRecord(country)) throw new CatProxiesError("invalid_response");
    const { code, name, available } = country;
    if (typeof code !== "string" || !/^[A-Z]{2}$/.test(code) || countryCodes.has(code)
      || !isNonemptyString(name) || !isNonnegativeInteger(available)) {
      throw new CatProxiesError("invalid_response");
    }
    countryCodes.add(code);
    return { code, name, available };
  });

  return { countries, allowedCountryCodes: [...countryCodes] };
}
