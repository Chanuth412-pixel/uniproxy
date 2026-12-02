import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { datacenterCountriesResponse } from "./fixtures/catproxies-datacenter-countries.mjs";

const loadModule = createRequire(import.meta.url);
const {
  CatProxiesError, getCatProxiesAccount, getCatProxiesPackagesPage, getAllCatProxiesPackages, getCatProxiesDatacenterCountries,
} = loadModule("../app/lib/supplier/catproxies.server.ts");
const apiKey = "cp_customer-example-key";
const account = {
  country: "Germany", balance: 42.5, currency: "USD", pricing: "retail",
  totalOrders: 12, activeOrders: 3, rateLimits: { requestsPerHour: 1000 },
};
const datacenter = {
  id: "datacenter-package", title: "Datacenter - 30 Days", proxyType: "DatacenterP", price: 16.75,
  bandwidth: 250, ips: 100, speed: 0, days: 30, hidden: false,
};
const ipv6 = {
  id: "ipv6-unlimited-package", title: "IPv6 Unlimited - 7 Days", proxyType: "Ipv6p", price: 8.25,
  bandwidth: null, ips: null, speed: 60, days: 7, hidden: false,
};

function accountResponse(overrides) {
  return { type: "response", message: "success", payload: { ...account, ...overrides } };
}

function packagesResponse(packages, { page = 1, pageSize = 50, total = packages.length, pages = Math.ceil(total / pageSize) } = {}) {
  return {
    type: "response", message: "success", payload: { packages },
    pagination: { page, pageSize, Total: total, Pages: pages },
  };
}

function configure(context, overrides = {}) {
  const settings = { CATPROXIES_API_KEY: apiKey, CATPROXIES_REQUEST_TIMEOUT_MS: "10000", ...overrides };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

test("reads the documented account information with the CatProxies bearer token", async (context) => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(accountResponse({ email: "private@example.test", displayName: "Private Name" })));

  assert.deepEqual(await getCatProxiesAccount(), { rateLimits: account.rateLimits });
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "https://catproxies.com/api/v1/user/account");
  assert.equal(options.method, "GET");
  const headers = new Headers(options.headers);
  assert.equal(headers.get("Authorization"), `Bearer ${apiKey}`);
  assert.equal(headers.get("Accept"), "application/json");
  assert.equal(options.cache, "no-store");
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
});

test("rejects missing or malformed configuration before requesting the supplier", async (context) => {
  configure(context, { CATPROXIES_API_KEY: undefined });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(accountResponse()));

  await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code: "configuration" });
  process.env.CATPROXIES_API_KEY = "invalid-secret";
  await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code: "configuration" });
  process.env.CATPROXIES_API_KEY = apiKey;
  process.env.CATPROXIES_REQUEST_TIMEOUT_MS = "0";
  await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code: "configuration" });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("times out both a stalled request and a stalled response body", { timeout: 2000 }, async (context) => {
  configure(context, { CATPROXIES_REQUEST_TIMEOUT_MS: "25" });
  let responseStarted = false;
  const fetchMock = context.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    if (!responseStarted) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    return new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    }));
  });

  await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code: "timeout" });
  responseStarted = true;
  await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code: "timeout" });
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.ok(fetchMock.mock.calls.every(({ arguments: [, { signal }] }) => signal.aborted));
});

test("classifies supplier HTTP errors without exposing their bodies or retrying", async (context) => {
  configure(context);
  let status;
  let bodyReads = 0;
  const fetchMock = context.mock.method(globalThis, "fetch", async () => {
    const response = Response.json({ type: "error", message: `Private account data and ${apiKey}` }, { status });
    response.json = async () => { bodyReads += 1; };
    return response;
  });
  const errors = [
    [401, "authentication", "CatProxies denied API access."],
    [403, "authentication", "CatProxies denied API access."],
    [429, "rate_limit", "The CatProxies API rate limit was reached."],
    [500, "supplier_error", "The CatProxies API is temporarily unavailable."],
    [502, "supplier_error", "The CatProxies API is temporarily unavailable."],
    [400, "request_failed", "The CatProxies API rejected the request."],
  ];

  for (const [statusCode, code, message] of errors) {
    status = statusCode;
    await assert.rejects(getCatProxiesAccount(), { name: "CatProxiesError", code, status: statusCode, message });
  }
  assert.equal(bodyReads, 0);
  assert.equal(fetchMock.mock.callCount(), errors.length);
});

test("sanitizes network failures", async (context) => {
  configure(context);
  context.mock.method(globalThis, "fetch", async () => { throw new TypeError(`Underlying error with ${apiKey}`); });

  await assert.rejects(getCatProxiesAccount(), (error) => {
    assert.ok(error instanceof CatProxiesError);
    assert.equal(error.code, "network");
    assert.equal(error.message, "Could not communicate with CatProxies.");
    assert.equal(error.cause, undefined);
    return true;
  });
});

test("rejects malformed JSON and invalid account fields", async (context) => {
  configure(context);
  let response;
  context.mock.method(globalThis, "fetch", async () => response);

  for (const malformed of [
    new Response(`invalid JSON containing ${apiKey}`),
    Response.json({}),
    Response.json(account),
    Response.json({ ...accountResponse(), type: "error" }),
    Response.json(accountResponse({ rateLimits: { requestsPerHour: "1000" } })),
    Response.json(accountResponse({ balance: -1 })),
    Response.json(accountResponse({ activeOrders: 13 })),
    Response.json(accountResponse({ pricing: "reseller" })),
    Response.json(accountResponse({ currency: "EUR" })),
  ]) {
    response = malformed;
    await assert.rejects(getCatProxiesAccount(), {
      name: "CatProxiesError", code: "invalid_response", message: "The CatProxies API returned an invalid response.",
    });
  }
});

test("reads customer packages with documented filters and keeps only needed fields", async (context) => {
  configure(context);
  const products = { DatacenterP: datacenter, Ipv6p: ipv6 };
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const product = products[url.searchParams.get("proxyType")];
    const page = Number(url.searchParams.get("page"));
    const pageSize = Number(url.searchParams.get("pageSize"));
    return Response.json(packagesResponse([{ ...product, description: "Private description" }], { page, pageSize, total: page, pages: page }));
  });

  for (const [query, product] of [
    [{ page: 2, pageSize: 1, proxyType: "DatacenterP" }, datacenter],
    [{ proxyType: "Ipv6p" }, ipv6],
  ]) {
    const page = query.page ?? 1;
    assert.deepEqual(await getCatProxiesPackagesPage(query), {
      packages: [product],
      pagination: { page, pageSize: query.pageSize ?? 50, total: page, pages: page },
    });
  }

  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => url), [
    "https://catproxies.com/api/v1/user/packages?page=2&pageSize=1&proxyType=DatacenterP",
    "https://catproxies.com/api/v1/user/packages?page=1&pageSize=50&proxyType=Ipv6p",
  ]);
});

test("retrieves all package pages in order and honors the effective page size", async (context) => {
  configure(context);
  const traffic = { ...ipv6, id: "ipv6-traffic-package", bandwidth: 100, speed: 0 };
  const packages = [ipv6, traffic];
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const page = Number(new URL(input).searchParams.get("page"));
    return Response.json(packagesResponse([packages[page - 1]], { page, pageSize: 1, total: 2 }));
  });

  assert.deepEqual(await getAllCatProxiesPackages({ proxyType: "Ipv6p" }), packages);
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => new URL(url).search), [
    "?page=1&pageSize=50&proxyType=Ipv6p",
    "?page=2&pageSize=1&proxyType=Ipv6p",
  ]);
});

test("rejects pagination whose totals change during retrieval", async (context) => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const page = Number(new URL(input).searchParams.get("page"));
    const packages = [{ ...ipv6, id: `ipv6-package-${page}` }];
    return Response.json(packagesResponse(packages, { page, pageSize: 1, total: page === 1 ? 2 : 3 }));
  });

  await assert.rejects(getAllCatProxiesPackages({ pageSize: 1, proxyType: "Ipv6p" }), {
    name: "CatProxiesError", code: "invalid_response",
  });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("preserves visibility for catalog mapping", async (context) => {
  configure(context);
  const packages = [datacenter, { ...datacenter, id: "hidden-package", hidden: true }];
  context.mock.method(globalThis, "fetch", async () => Response.json(packagesResponse(packages)));
  assert.deepEqual((await getCatProxiesPackagesPage({ proxyType: "DatacenterP" })).packages, packages);
});

test("accepts an empty catalog and refuses unbounded pagination", async (context) => {
  configure(context);
  const query = { proxyType: "DatacenterP", pageSize: 1 };
  let response = packagesResponse([], { pageSize: 1 });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(response));
  assert.deepEqual(await getAllCatProxiesPackages(query), []);
  assert.equal(fetchMock.mock.callCount(), 1);

  response = packagesResponse([datacenter], { pageSize: 1, total: 101 });
  await assert.rejects(getAllCatProxiesPackages(query), { name: "CatProxiesError", code: "pagination_limit" });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("rejects unsupported filters and malformed package responses", async (context) => {
  configure(context);
  const query = { proxyType: "DatacenterP" };
  let response;
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(response));

  for (const overrides of [{ page: 0 }, { page: 1.5 }, { pageSize: 0 }, { pageSize: 101 }, { proxyType: "Isp" }, { proxyType: undefined }]) {
    await assert.rejects(getCatProxiesPackagesPage({ ...query, ...overrides }), { name: "CatProxiesError", code: "invalid_request" });
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  const valid = packagesResponse([datacenter]);
  for (const malformed of [
    { ...valid, type: "error" },
    { ...valid, message: null },
    { ...valid, payload: { packages: {} } },
    { ...valid, pagination: { ...valid.pagination, Total: -1 } },
    { ...valid, pagination: { ...valid.pagination, page: 2 } },
    { ...valid, pagination: { ...valid.pagination, pageSize: 51 } },
    { ...valid, pagination: { ...valid.pagination, Pages: 2 } },
    packagesResponse([], { total: 1 }),
    packagesResponse([{ ...datacenter, id: " " }]),
    packagesResponse([{ ...datacenter, price: "16.75" }]),
    packagesResponse([{ ...datacenter, bandwidth: "unlimited" }]),
    packagesResponse([{ ...datacenter, ips: 0.5 }]),
    packagesResponse([{ ...datacenter, speed: -1 }]),
    packagesResponse([{ ...datacenter, hidden: "false" }]),
    packagesResponse([{ ...datacenter, hidden: undefined }]),
  ]) {
    response = malformed;
    await assert.rejects(getCatProxiesPackagesPage(query), { name: "CatProxiesError", code: "invalid_response" });
  }

  response = valid;
  await assert.rejects(getCatProxiesPackagesPage({ proxyType: "Ipv6p" }), { name: "CatProxiesError", code: "invalid_response" });
});

test("accepts the confirmed country stock response with empty pagination and new countries", async (context) => {
  configure(context);
  let payload = datacenterCountriesResponse.payload;
  const fetchMock = context.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...datacenterCountriesResponse, payload }));

  assert.deepEqual(await getCatProxiesDatacenterCountries(), {
    countries: payload, allowedCountryCodes: ["US", "CA", "DE", "GB", "NL", "BR"],
  });
  assert.equal(fetchMock.mock.calls[0].arguments[0], "https://catproxies.com/api/v1/user/packages/datacenterp-countries");

  payload = [...payload, { name: "Japan", code: "JP", available: 512 }];
  assert.deepEqual(await getCatProxiesDatacenterCountries(), {
    countries: payload, allowedCountryCodes: ["US", "CA", "DE", "GB", "NL", "BR", "JP"],
  });
});

test("reads an unpaginated country stock array and preserves zero stock", async (context) => {
  configure(context);
  const payload = [{ code: "US", name: "United States", available: 4832 }, { code: "CA", name: "Canada", available: 0 }];
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json({
    type: "response", message: "success", payload,
  }));

  assert.deepEqual(await getCatProxiesDatacenterCountries(), {
    countries: payload, allowedCountryCodes: ["US", "CA"],
  });
  assert.equal(fetchMock.mock.calls[0].arguments[0], "https://catproxies.com/api/v1/user/packages/datacenterp-countries");
});

test("rejects malformed stock entries and duplicate country codes", async (context) => {
  configure(context);
  let payload;
  context.mock.method(globalThis, "fetch", async () => Response.json({ type: "response", message: "success", payload }));
  const country = { code: "US", name: "United States", available: 1 };
  for (const malformed of [
    { countries: [country], allowedCountryCodes: ["US"] },
    [country, { ...country, name: "Duplicate", available: 10 }],
    [{ ...country, code: "us" }],
    [{ ...country, code: "USA" }],
    [{ ...country, code: "U1" }],
    [{ ...country, code: "US " }],
    [{ ...country, name: 1 }],
    [{ ...country, name: " " }],
    [{ ...country, available: -1 }],
    [{ ...country, available: 1.5 }],
    [{ ...country, available: "1" }],
    [{ ...country, available: Number.MAX_SAFE_INTEGER + 1 }],
  ]) {
    payload = malformed;
    await assert.rejects(getCatProxiesDatacenterCountries(), { name: "CatProxiesError", code: "invalid_response" });
  }
});
