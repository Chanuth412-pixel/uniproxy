import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const stockPath = loadModule.resolve("../app/lib/supplier/datacenter-stock.server.ts");
const checkoutPath = loadModule.resolve("../app/lib/orders/datacenter-checkout.server.ts");
const { readOrderRequest, validateOrderRequest } = loadModule("../app/lib/orders/order-request.ts");
delete process.env.PROXY_MARKUP_PERCENT;
const { pricingCatalog } = loadModule("../app/lib/catalog/catalog.server.ts");
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");
const apiKey = `cp_${"a".repeat(64)}`;
const packageDetails = {
  proxyType: "DatacenterP", title: "Datacenter", bandwidth: "1000", ips: 1000,
  speed: null, days: 30, resellerPrice: 37, hidden: false,
};
const catalog = mapCatProxiesCatalog([
  { ...packageDetails, packageId: "private-datacenter-package" },
  { ...packageDetails, packageId: "private-small-package", bandwidth: "250", ips: 100, resellerPrice: 20 },
]);

function setup(context, interval) {
  const settings = {
    CATPROXIES_API_KEY: apiKey,
    CATPROXIES_REQUEST_TIMEOUT_MS: "10000",
    CATPROXIES_DATACENTER_STOCK_REFRESH_INTERVAL_MS: interval,
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  let now = 1000;
  context.mock.method(Date, "now", () => now);
  context.after(() => {
    delete loadModule.cache[checkoutPath];
    delete loadModule.cache[stockPath];
  });
  return {
    ...loadModule(stockPath),
    ...loadModule(checkoutPath),
    advanceTo: (time) => { now = time; },
  };
}

function stockResponse({ US, DE, CA }, allowedCountryCodes = ["US", "DE", "CA"]) {
  const countries = [
    ["US", "United States", US], ["DE", "Germany", DE], ["CA", "Canada", CA],
  ].flatMap(([code, name, available]) => available === undefined ? [] : [{ code, name, available }]);
  return Response.json({ type: "response", message: "Success", payload: { countries, allowedCountryCodes } });
}

function mockStock(context, respond) {
  return context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://catproxies.com/api/v1/public/datacenterp-countries");
    assert.equal(options.method, "GET");
    assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${apiKey}`);
    return respond();
  });
}

function checkoutForm(allocation, offerId = "30.1000.1000", addOn) {
  const query = new URLSearchParams({ product: "datacenter", plan: "datacenter", offer: offerId });
  if (addOn) query.append("extra", addOn);
  const form = new FormData();
  form.set("selection", query.toString());
  form.set("idempotencyKey", "7c0a455b-f22c-4191-9bc5-1a41b56f8928");
  for (const [code, quantity] of Object.entries(allocation)) form.set(`allocation.${code}`, String(quantity));
  return form;
}

test("checks valid allocations against a fresh stock snapshot and keeps total and add-on validation", async (context) => {
  const { getDatacenterCountryStock, validateDatacenterCheckoutAvailability } = setup(context);
  const fetchMock = mockStock(context, () => stockResponse({ US: 600, DE: 400 }));

  const wrongTotal = await validateDatacenterCheckoutAvailability(checkoutForm({ us: 999 }), catalog);
  assert.equal(wrongTotal.code, "invalid_checkout");
  assert.match(wrongTotal.error, /Allocate exactly 1,000 IPs/);
  const invalidAddon = await validateDatacenterCheckoutAvailability(
    checkoutForm({ us: 100 }, "30.250.100", "concurrency:1"), catalog,
  );
  assert.equal(invalidAddon.code, "invalid_checkout");
  assert.match(invalidAddon.error, /add-ons are unavailable/);
  assert.equal(fetchMock.mock.callCount(), 0);

  const valid = checkoutForm({ us: 600, de: 400, gb: 0 }, "30.1000.1000", "concurrency:1");
  assert.deepEqual(await validateDatacenterCheckoutAvailability(valid, catalog), { ok: true });
  const copy = await getDatacenterCountryStock();
  copy.availability.countries[0].available = 0;
  assert.deepEqual(await validateDatacenterCheckoutAvailability(valid, catalog), { ok: true });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("distinguishes insufficient stock, zero stock and countries outside the supplier allowlist", async (context) => {
  const { validateDatacenterCheckoutAvailability } = setup(context);
  const fetchMock = mockStock(context, () => stockResponse({ US: 999, DE: 0 }));

  for (const [allocation, code] of [
    [{ us: 1000 }, "insufficient_stock"],
    [{ us: 999, de: 1 }, "insufficient_stock"],
    [{ us: 999, ca: 1 }, "insufficient_stock"],
    [{ us: 999, gb: 1 }, "unsupported_country"],
  ]) {
    const result = await validateDatacenterCheckoutAvailability(checkoutForm(allocation), catalog);
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.ok(!result.error.includes("999"));
  }
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("refreshes at 30 seconds and uses changed stock and country eligibility", async (context) => {
  const { validateDatacenterCheckoutAvailability, advanceTo } = setup(context);
  let changed = false;
  const fetchMock = mockStock(context, () => changed
    ? stockResponse({ DE: 999, CA: 1 }, ["DE", "CA"])
    : stockResponse({ US: 1000, DE: 1000 }, ["US", "DE"]));
  const us = checkoutForm({ us: 1000 });
  assert.deepEqual(await validateDatacenterCheckoutAvailability(us, catalog), { ok: true });

  changed = true;
  advanceTo(30999);
  assert.deepEqual(await validateDatacenterCheckoutAvailability(us, catalog), { ok: true });
  assert.equal(fetchMock.mock.callCount(), 1);

  advanceTo(31000);
  assert.equal((await validateDatacenterCheckoutAvailability(us, catalog)).code, "unsupported_country");
  assert.equal((await validateDatacenterCheckoutAvailability(checkoutForm({ de: 1000 }), catalog)).code, "insufficient_stock");
  assert.deepEqual(await validateDatacenterCheckoutAvailability(checkoutForm({ de: 999, ca: 1 }), catalog), { ok: true });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("retains an expired snapshot during supplier failure and keeps test validation independent", async (context) => {
  const { getDatacenterCountryStock, validateDatacenterCheckoutAvailability, advanceTo } = setup(context, "100");
  let failed = false;
  const fetchMock = mockStock(context, () => failed
    ? new Response(`Private supplier details ${apiKey}`, { status: 503 })
    : stockResponse({ US: 1000 }));
  const form = checkoutForm({ us: 1000 });
  assert.deepEqual(await validateDatacenterCheckoutAvailability(form, catalog), { ok: true });

  failed = true;
  advanceTo(1100);
  assert.deepEqual(await validateDatacenterCheckoutAvailability(form, catalog), {
    ok: false, code: "stock_unavailable", error: "Datacenter availability is temporarily unavailable. Try again shortly.",
  });
  assert.deepEqual(await getDatacenterCountryStock(), { availability: null, lastSuccessfulRefreshAtMs: 1000 });
  assert.equal(validateOrderRequest(readOrderRequest(form), pricingCatalog).order.status, "TEST");
  assert.equal(fetchMock.mock.callCount(), 2);

  failed = false;
  advanceTo(1200);
  assert.deepEqual(await validateDatacenterCheckoutAvailability(form, catalog), { ok: true });
  assert.equal((await getDatacenterCountryStock()).lastSuccessfulRefreshAtMs, 1200);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test("fails closed on a malformed response with no previous stock snapshot", async (context) => {
  const { getDatacenterCountryStock, validateDatacenterCheckoutAvailability } = setup(context);
  const fetchMock = mockStock(context, () => stockResponse({ US: -1 }));
  assert.equal((await validateDatacenterCheckoutAvailability(checkoutForm({ us: 1000 }), catalog)).code, "stock_unavailable");
  assert.deepEqual(await getDatacenterCountryStock(), { availability: null, lastSuccessfulRefreshAtMs: null });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("concurrent checkout checks share the same stock refresh", async (context) => {
  const { validateDatacenterCheckoutAvailability } = setup(context);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const fetchMock = mockStock(context, () => pending);
  const checks = [
    validateDatacenterCheckoutAvailability(checkoutForm({ us: 999, ca: 1 }), catalog),
    validateDatacenterCheckoutAvailability(checkoutForm({ us: 1000 }), catalog),
  ];
  try {
    assert.equal(fetchMock.mock.callCount(), 1);
  } finally {
    release(stockResponse({ US: 999, CA: 1 }));
  }
  const [valid, insufficient] = await Promise.all(checks);
  assert.deepEqual(valid, { ok: true });
  assert.equal(insufficient.code, "insufficient_stock");
  assert.equal(fetchMock.mock.callCount(), 1);
});
