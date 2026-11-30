import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const {
  CatProxiesError, getCatProxiesAccount, getCatProxiesStorePage, getAllCatProxiesPackages, getCatProxiesDatacenterCountries,
} = loadModule("../app/lib/supplier/catproxies.server.ts");
const apiKey = `cp_${"a".repeat(64)}`;
const account = {
  rateLimits: {
    requestsPerHour: 1000,
    requestsUsed: 47,
    requestsRemaining: 953,
    resetAt: "2025-11-29T21:00:00.000Z",
  },
};
const datacenter = {
  packageId: "datacenter-package", title: "Datacenter - 30 Days", proxyType: "DatacenterP", resellerPrice: 16.75,
  bandwidth: 250, ips: 100, speed: null, days: 30,
};
const ipv6 = {
  packageId: "ipv6-unlimited-package", title: "IPv6 Unlimited - 7 Days", proxyType: "Ipv6p", resellerPrice: 8.25,
  bandwidth: "0", ips: null, speed: 60, days: 7,
};
const customIsp = {
  packageId: "a1b2c3d4-0003-4a5b-8c9d-0e1f2a3b4c5d",
  title: "Custom ISP Standard - 1 Month", proxyType: "Isp", resellerPrice: 3.2,
  bandwidth: null, ips: null, speed: null, days: 30,
};

function storeResponse(products, { page = 1, pageSize = 20, totalProducts = products.length, totalPages = 1 } = {}) {
  return {
    type: "response", message: "Success", payload: { products, totalProducts },
    pagination: { page, pageSize, totalPages, hasMore: page < totalPages },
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
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json({
    ...account, unexpectedField: "do not pass this through",
  }));

  assert.deepEqual(await getCatProxiesAccount(), account);
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "https://catproxies.com/api/v1/public/account");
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
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(account));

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
    Response.json({ rateLimits: { ...account.rateLimits, requestsRemaining: "953" } }),
    Response.json({ rateLimits: { ...account.rateLimits, requestsUsed: -1 } }),
    Response.json({ rateLimits: { ...account.rateLimits, resetAt: "bad timestamp" } }),
  ]) {
    response = malformed;
    await assert.rejects(getCatProxiesAccount(), {
      name: "CatProxiesError", code: "invalid_response", message: "The CatProxies API returned an invalid response.",
    });
  }
});

test("reads store packages with documented filters and preserves nullable fields and raw prices", async (context) => {
  configure(context);
  const products = new Map([
    ["DatacenterP", datacenter],
    ["Ipv6p", ipv6],
    [null, { ...customIsp, customIsp: {
      tier: "standard", tierLabel: "Standard", length: "1_month",
      replacementPrice: 1.1, carrierFeePerIp: 0.35, maxReplacements: 5,
    }, locations: [] }],
  ]);
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const product = products.get(url.searchParams.get("proxyType"));
    const page = Number(url.searchParams.get("page"));
    const pageSize = Number(url.searchParams.get("pageSize"));
    return Response.json(storeResponse([product], { page, pageSize, totalProducts: page, totalPages: page }));
  });

  const queries = [
    [{ page: 2, pageSize: 1, proxyType: "DatacenterP" }, datacenter],
    [{ page: 1, pageSize: 10, proxyType: "Ipv6p" }, ipv6],
    [undefined, customIsp],
  ];
  for (const [query, product] of queries) {
    const result = await getCatProxiesStorePage(query);
    const page = query?.page ?? 1;
    assert.deepEqual(result, {
      payload: { products: [product], totalProducts: page },
      pagination: { page, pageSize: query?.pageSize ?? 20, totalPages: page, hasMore: false },
    });
  }

  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => url), [
    "https://catproxies.com/api/v1/public/store?page=2&pageSize=1&proxyType=DatacenterP",
    "https://catproxies.com/api/v1/public/store?page=1&pageSize=10&proxyType=Ipv6p",
    "https://catproxies.com/api/v1/public/store?page=1&pageSize=20",
  ]);
});

test("retrieves all store pages in order and repeats the selected filter", async (context) => {
  configure(context);
  const traffic = { ...ipv6, packageId: "ipv6-traffic-package", bandwidth: 100, speed: null };
  const packages = [ipv6, traffic];
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const page = Number(new URL(input).searchParams.get("page"));
    return Response.json(storeResponse([packages[page - 1]], { page, pageSize: 1, totalProducts: 2, totalPages: 2 }));
  });

  assert.deepEqual(await getAllCatProxiesPackages({ pageSize: 1, proxyType: "Ipv6p" }), packages);
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => new URL(url).search), [
    "?page=1&pageSize=1&proxyType=Ipv6p",
    "?page=2&pageSize=1&proxyType=Ipv6p",
  ]);
});

test("rejects store pagination whose totals change during retrieval", async (context) => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, "fetch", async (input) => {
    const page = Number(new URL(input).searchParams.get("page"));
    const products = [{ ...ipv6, packageId: `ipv6-package-${page}` }];
    return Response.json(storeResponse(products, { page, pageSize: 1, totalProducts: page === 1 ? 2 : 3, totalPages: 2 }));
  });

  await assert.rejects(getAllCatProxiesPackages({ pageSize: 1, proxyType: "Ipv6p" }), {
    name: "CatProxiesError", code: "invalid_response",
  });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("preserves documented package visibility for catalog mapping", async (context) => {
  configure(context);
  const products = [{ ...datacenter, hidden: false }, { ...ipv6, hidden: true }];
  context.mock.method(globalThis, "fetch", async () => Response.json(storeResponse(products)));

  assert.deepEqual((await getCatProxiesStorePage()).payload.products, products);
});

test("accepts an empty store and refuses to fetch an unbounded number of pages", async (context) => {
  configure(context);
  let response = storeResponse([], { pageSize: 100, totalPages: 0 });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(response));
  assert.deepEqual(await getAllCatProxiesPackages(), []);
  assert.equal(fetchMock.mock.callCount(), 1);

  response = storeResponse([datacenter], { pageSize: 100, totalProducts: 10_001, totalPages: 101 });
  await assert.rejects(getAllCatProxiesPackages(), { name: "CatProxiesError", code: "pagination_limit" });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("rejects invalid store parameters and malformed store envelopes, products and pagination", async (context) => {
  configure(context);
  let response;
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(response));

  for (const query of [{ page: 0 }, { page: 1.5 }, { pageSize: 0 }, { pageSize: 101 }, { proxyType: "" }]) {
    await assert.rejects(getCatProxiesStorePage(query), { name: "CatProxiesError", code: "invalid_request" });
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  const valid = storeResponse([datacenter]);
  for (const malformed of [
    { ...valid, type: "error" },
    { ...valid, message: null },
    { ...valid, payload: { ...valid.payload, products: {} } },
    { ...valid, payload: { ...valid.payload, totalProducts: -1 } },
    { ...valid, pagination: { ...valid.pagination, page: 2 } },
    { ...valid, pagination: { ...valid.pagination, pageSize: 101 } },
    { ...valid, pagination: { ...valid.pagination, totalPages: 2 } },
    { ...valid, pagination: { ...valid.pagination, hasMore: "false" } },
    storeResponse([], { totalProducts: 1, totalPages: 0 }),
    storeResponse([{ ...datacenter, packageId: " " }]),
    storeResponse([{ ...datacenter, resellerPrice: "16.75" }]),
    storeResponse([{ ...datacenter, bandwidth: "unlimited" }]),
    storeResponse([{ ...datacenter, ips: 0.5 }]),
    storeResponse([{ ...datacenter, speed: -1 }]),
    storeResponse([{ ...datacenter, hidden: "false" }]),
  ]) {
    response = malformed;
    await assert.rejects(getCatProxiesStorePage(), { name: "CatProxiesError", code: "invalid_response" });
  }

  response = valid;
  await assert.rejects(getCatProxiesStorePage({ proxyType: "Ipv6p" }), { name: "CatProxiesError", code: "invalid_response" });
});

test("reads Datacenter country availability and preserves zero stock", async (context) => {
  configure(context);
  const payload = {
    countries: [{ code: "US", name: "United States", available: 4832 }, { code: "CA", name: "Canada", available: 0 }],
    allowedCountryCodes: ["US", "CA", "DE", "GB", "NL"],
  };
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json({
    type: "response", message: "Success", payload,
  }));

  assert.deepEqual(await getCatProxiesDatacenterCountries(), payload);
  assert.equal(fetchMock.mock.calls[0].arguments[0], "https://catproxies.com/api/v1/public/datacenterp-countries");
});

test("rejects malformed Datacenter countries and allowed country codes", async (context) => {
  configure(context);
  let payload;
  context.mock.method(globalThis, "fetch", async () => Response.json({ type: "response", message: "Success", payload }));
  const country = { code: "US", name: "United States", available: 1 };
  const valid = { countries: [country], allowedCountryCodes: ["US"] };

  for (const malformed of [
    { ...valid, countries: {} },
    { ...valid, countries: [country, country] },
    { ...valid, countries: [{ ...country, code: "us" }] },
    { ...valid, countries: [{ ...country, name: " " }] },
    { ...valid, countries: [{ ...country, available: -1 }] },
    { ...valid, countries: [{ ...country, available: 1.5 }] },
    { ...valid, countries: [{ ...country, available: "1" }] },
    { ...valid, allowedCountryCodes: "US" },
    { ...valid, allowedCountryCodes: ["US", "ZZ"] },
    { ...valid, allowedCountryCodes: ["US", "US"] },
    { ...valid, allowedCountryCodes: ["CA"] },
  ]) {
    payload = malformed;
    await assert.rejects(getCatProxiesDatacenterCountries(), { name: "CatProxiesError", code: "invalid_response" });
  }
});
