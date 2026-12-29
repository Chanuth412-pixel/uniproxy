import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { datacenterCountriesResponse } from "./fixtures/catproxies-datacenter-countries.mjs";

const loadModule = createRequire(import.meta.url);
const stockPath = loadModule.resolve("../app/lib/supplier/datacenter-stock.server.ts");
const checkoutPath = loadModule.resolve("../app/lib/orders/datacenter-checkout.server.ts");
const { readOrderRequest, validateOrderRequest } = loadModule("../app/lib/orders/order-request.ts");
delete process.env.PROXY_MARKUP_PERCENT;
const { pricingCatalog } = loadModule("../app/lib/catalog/catalog.server.ts");
const { getCheckoutContext } = loadModule("../app/lib/catalog/checkout-context.server.ts");
const { CheckoutQuote } = loadModule("../app/components/catalog/checkout-quote.tsx");
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");
const apiKey = `cp_${"a".repeat(64)}`;
const packageDetails = {
  proxyType: "DatacenterP", title: "Datacenter", bandwidth: 1000, ips: 1000,
  speed: null, days: 30, price: 37, hidden: false,
};
const catalog = mapCatProxiesCatalog([
  { ...packageDetails, id: "private-datacenter-package" },
  { ...packageDetails, id: "private-small-package", bandwidth: 250, ips: 100, price: 20 },
], "listed-price-provisional");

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

function stockResponse({ US, DE, CA }) {
  const countries = [
    ["US", "United States", US], ["DE", "Germany", DE], ["CA", "Canada", CA],
  ].flatMap(([code, name, available]) => available === undefined ? [] : [{ code, name, available }]);
  return Response.json({ type: "response", message: "Success", payload: countries });
}

function mockStock(context, respond) {
  return context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://catproxies.com/api/v1/user/packages/datacenterp-countries");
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

test("distinguishes insufficient and zero stock from missing countries", async (context) => {
  const { checkDatacenterCountryStock, validateDatacenterCheckoutAvailability } = setup(context);
  const fetchMock = mockStock(context, () => stockResponse({ US: 999, DE: 0 }));

  for (const [allocation, code] of [
    [{ us: 1000 }, "insufficient_stock"],
    [{ us: 999, de: 1 }, "insufficient_stock"],
    [{ us: 999, ca: 1 }, "unsupported_country"],
    [{ us: 999, gb: 1 }, "unsupported_country"],
  ]) {
    const result = await validateDatacenterCheckoutAvailability(checkoutForm(allocation), catalog);
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.ok(!result.error.includes("999"));
  }
  assert.equal((await checkDatacenterCountryStock({ FR: 1 })).code, "unsupported_country");
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("accepts Brazil in supplier checkout and renders its allocation field from the stock snapshot", async (context) => {
  const { getDatacenterCountryStock, validateDatacenterCheckoutAvailability } = setup(context);
  const fetchMock = mockStock(context, () => Response.json(datacenterCountriesResponse));
  const duplicate = checkoutForm({ br: 1000 });
  duplicate.append("allocation.br", "0");
  for (const invalid of [checkoutForm({ bra: 1000 }), checkoutForm({ br: 1000.5 }), duplicate]) {
    assert.equal((await validateDatacenterCheckoutAvailability(invalid, catalog)).code, "invalid_checkout");
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  const form = checkoutForm({ br: 1000 });
  assert.deepEqual(await validateDatacenterCheckoutAvailability(form, catalog), { ok: true });
  assert.match(readOrderRequest(form).error, /each listed Datacenter country/);

  const { locations } = await getDatacenterCountryStock();
  assert.deepEqual(locations.at(-1), { id: "br", label: "Brazil" });
  const checkout = getCheckoutContext(new URLSearchParams(form.get("selection")));
  const props = { context: checkout, description: "Checkout preview", forOrder: true };
  const live = renderToStaticMarkup(createElement(CheckoutQuote, { ...props, allocationLocations: locations }));
  assert.match(live, /Brazil<\/span><input[^>]*name="allocation\.br"/);
  assert.doesNotMatch(live, /8192|1792|1024/);
  const unavailable = renderToStaticMarkup(createElement(CheckoutQuote, props));
  assert.match(unavailable, /country availability is temporarily unavailable/);
  assert.doesNotMatch(unavailable, /Brazil|United States/);
  assert.doesNotMatch(unavailable, /name="allocation\./);
  const outOfStock = renderToStaticMarkup(createElement(CheckoutQuote, {
    ...props, allocationLocations: [{ id: "br", label: "Brazil", available: 0 }],
  }));
  assert.match(outOfStock, /country pools are out of stock/);
  assert.doesNotMatch(outOfStock, /name="allocation\./);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("validates temporary test-order allocations against current supplier stock", async (context) => {
  const { validateDatacenterCheckoutAvailability } = setup(context);
  mockStock(context, () => stockResponse({ US: 999, CA: 1 }));

  assert.deepEqual(
    await validateDatacenterCheckoutAvailability(checkoutForm({ us: 999, ca: 1 }), pricingCatalog),
    { ok: true },
  );
  assert.equal(
    (await validateDatacenterCheckoutAvailability(checkoutForm({ us: 1000 }), pricingCatalog)).code,
    "insufficient_stock",
  );
});

test("refreshes at 30 seconds and replaces country eligibility and stock", async (context) => {
  const { validateDatacenterCheckoutAvailability, advanceTo } = setup(context);
  let changed = false;
  const fetchMock = mockStock(context, () => changed
    ? Response.json({ ...datacenterCountriesResponse, payload: [
      { code: "DE", name: "Germany", available: 999 }, { code: "JP", name: "Japan", available: 1 },
    ] })
    : Response.json(datacenterCountriesResponse));
  const brazil = checkoutForm({ br: 1000 });
  const newCountry = checkoutForm({ de: 999, jp: 1 });
  assert.deepEqual(await validateDatacenterCheckoutAvailability(brazil, catalog), { ok: true });
  assert.equal((await validateDatacenterCheckoutAvailability(newCountry, catalog)).code, "unsupported_country");

  changed = true;
  advanceTo(30999);
  assert.deepEqual(await validateDatacenterCheckoutAvailability(brazil, catalog), { ok: true });
  assert.equal(fetchMock.mock.callCount(), 1);

  advanceTo(31000);
  assert.equal((await validateDatacenterCheckoutAvailability(brazil, catalog)).code, "unsupported_country");
  assert.equal((await validateDatacenterCheckoutAvailability(checkoutForm({ de: 1000 }), catalog)).code, "insufficient_stock");
  assert.deepEqual(await validateDatacenterCheckoutAvailability(newCountry, catalog), { ok: true });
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
  assert.deepEqual(await getDatacenterCountryStock(), { availability: null, locations: [], lastSuccessfulRefreshAtMs: 1000 });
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
  assert.deepEqual(await getDatacenterCountryStock(), { availability: null, locations: [], lastSuccessfulRefreshAtMs: null });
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
