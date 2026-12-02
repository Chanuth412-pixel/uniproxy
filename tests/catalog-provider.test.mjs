import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const providerPath = loadModule.resolve("../app/lib/supplier/catalog-provider.server.ts");
const apiKey = `cp_${"a".repeat(64)}`;
const datacenter = {
  proxyType: "DatacenterP", id: "private-datacenter-id", title: "Datacenter",
  bandwidth: 1000, ips: 1000, speed: null, days: 30, price: 37, hidden: false,
};
const ipv6 = {
  proxyType: "Ipv6p", id: "private-ipv6-id", title: "IPv6 Traffic",
  bandwidth: 100, ips: null, speed: null, days: 30, price: 20, hidden: false,
};

function setup(context, settings = {}) {
  const environment = {
    CATPROXIES_API_KEY: apiKey,
    CATPROXIES_REQUEST_TIMEOUT_MS: "10000",
    CATPROXIES_SELLING_PRICE_POLICY: "listed-price-provisional",
    CATPROXIES_PURCHASE_VAT_PERCENT: undefined,
    CATPROXIES_CATALOG_REFRESH_INTERVAL_MS: "100",
    CATPROXIES_CATALOG_MAX_AGE_MS: "250",
    PROXY_MARKUP_PERCENT: undefined,
    ...settings,
  };
  for (const [key, value] of Object.entries(environment)) {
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
  context.after(() => { delete loadModule.cache[providerPath]; });
  const provider = loadModule(providerPath);
  return { ...provider, advanceTo: (time) => { now = time; } };
}

function packagesResponse(products, totalProducts = products.length) {
  return Response.json({
    type: "response", message: "Success", payload: { packages: products },
    pagination: { page: 1, pageSize: 50, Total: totalProducts, Pages: totalProducts > 0 ? 1 : 0 },
  });
}

function mockPackages(context, respond) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "https://catproxies.com/api/v1/user/packages");
    assert.equal(url.searchParams.get("page"), "1");
    const proxyType = url.searchParams.get("proxyType");
    assert.ok(proxyType === "DatacenterP" || proxyType === "Ipv6p");
    calls.push(proxyType);
    return respond(proxyType);
  });
  return calls;
}

test("refreshes both product types on demand and reuses the snapshot until the refresh interval", async (context) => {
  const { getSupplierCatalogForBrowsing, getSupplierCatalogForCheckout, getSupplierCatalogStatus, advanceTo } = setup(context);
  let datacenterPrice = 37;
  const calls = mockPackages(context, (type) =>
    packagesResponse(type === "DatacenterP" ? [{ ...datacenter, price: datacenterPrice }] : [ipv6]));

  assert.equal(getSupplierCatalogStatus().freshness, "unavailable");
  assert.deepEqual(calls, []);
  const checkout = await getSupplierCatalogForCheckout();
  assert.equal(checkout.freshness, "fresh");
  assert.equal(checkout.lastSuccessfulRefreshAtMs, 1000);
  assert.equal(checkout.snapshotAgeMs, 0);
  const price = checkout.catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(price.catalogBasePriceCents, 3700);
  assert.equal(price.offer.totalCents, 4144);
  assert.equal(price.supplierPackageId, datacenter.id);
  assert.deepEqual(checkout.catalog.getAvailableProduct("ipv6").variants.map(({ id }) => id), ["traffic"]);

  datacenterPrice = 40;
  advanceTo(1099);
  const browse = await getSupplierCatalogForBrowsing();
  assert.equal(browse.freshness, "fresh");
  assert.equal(browse.snapshotAgeMs, 99);
  assert.equal(browse.products[0].variants[0].offers[0].totalCents, 4144);
  const serialized = JSON.stringify(browse);
  for (const privateValue of [apiKey, datacenter.id, ipv6.id, "catalogBasePriceCents", "markupPercent"]) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.deepEqual(calls, ["DatacenterP", "Ipv6p"]);

  advanceTo(1100);
  const updated = await getSupplierCatalogForCheckout();
  assert.equal(updated.lastSuccessfulRefreshAtMs, 1100);
  assert.equal(updated.catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000").offer.totalCents, 4480);
  assert.deepEqual(calls, ["DatacenterP", "Ipv6p", "DatacenterP", "Ipv6p"]);
});

test("shares one refresh and publishes only after both supplier responses finish", async (context) => {
  const { getSupplierCatalogForBrowsing, getSupplierCatalogForCheckout, getSupplierCatalogStatus, advanceTo } = setup(context);
  let releaseIpv6;
  const pendingIpv6 = new Promise((resolve) => { releaseIpv6 = resolve; });
  const calls = mockPackages(context, (type) => type === "DatacenterP" ? packagesResponse([datacenter]) : pendingIpv6);

  const browse = getSupplierCatalogForBrowsing();
  const checkout = getSupplierCatalogForCheckout();
  try {
    assert.deepEqual(calls, ["DatacenterP", "Ipv6p"]);
    assert.deepEqual(getSupplierCatalogStatus(), {
      freshness: "unavailable", lastSuccessfulRefreshAtMs: null, snapshotAgeMs: null, lastRefreshFailure: null, refreshing: true,
    });
    advanceTo(1060);
  } finally {
    releaseIpv6(packagesResponse([ipv6]));
  }

  const [browsing, checkingOut] = await Promise.all([browse, checkout]);
  assert.equal(browsing.lastSuccessfulRefreshAtMs, 1060);
  assert.equal(checkingOut.snapshotAgeMs, 0);
  assert.deepEqual(browsing.products.map(({ id }) => id), ["datacenter", "ipv6"]);
  assert.deepEqual(browsing.products, checkingOut.catalog.getPricingProducts());
  assert.deepEqual(calls, ["DatacenterP", "Ipv6p"]);
});

test("keeps the last good snapshot through failures and blocks stale or expired checkout data", async (context) => {
  const { getSupplierCatalogForBrowsing, getSupplierCatalogForCheckout, advanceTo } = setup(context);
  let supplierDown = false;
  const calls = mockPackages(context, (type) => {
    if (type === "Ipv6p") return packagesResponse([{ ...ipv6, price: supplierDown ? 25 : 20 }]);
    return supplierDown
      ? Response.json({ type: "error", message: `Private supplier details: ${apiKey}` }, { status: 503 })
      : packagesResponse([datacenter]);
  });

  const initial = await getSupplierCatalogForBrowsing();
  supplierDown = true;
  advanceTo(1100);
  const stale = await getSupplierCatalogForBrowsing();
  assert.equal(stale.freshness, "stale");
  assert.equal(stale.lastSuccessfulRefreshAtMs, 1000);
  assert.equal(stale.snapshotAgeMs, 100);
  assert.deepEqual(stale.products, initial.products);
  assert.deepEqual(stale.lastRefreshFailure, { code: "supplier_error", failedAtMs: 1100, status: 503 });
  assert.equal((await getSupplierCatalogForCheckout()).catalog, null);
  assert.equal(calls.length, 4);

  advanceTo(1200);
  assert.equal((await getSupplierCatalogForCheckout()).freshness, "stale");
  advanceTo(1250);
  const expired = await getSupplierCatalogForBrowsing();
  assert.equal(expired.freshness, "expired");
  assert.equal(expired.products, null);
  assert.equal(expired.lastSuccessfulRefreshAtMs, 1000);
  assert.equal(expired.snapshotAgeMs, 250);
  assert.equal(calls.length, 6);

  supplierDown = false;
  advanceTo(1300);
  const recovered = await getSupplierCatalogForCheckout();
  assert.equal(recovered.freshness, "fresh");
  assert.equal(recovered.lastSuccessfulRefreshAtMs, 1300);
  assert.equal(recovered.lastRefreshFailure, null);
  assert.equal(calls.length, 8);
});

test("an unsuccessful cold refresh stays unavailable while a validated empty catalog is a successful snapshot", async (context) => {
  const { getSupplierCatalogForBrowsing, getSupplierCatalogForCheckout, advanceTo } = setup(context);
  let rateLimited = true;
  const calls = mockPackages(context, (type) => type === "DatacenterP" && rateLimited
    ? new Response("Sensitive supplier failure", { status: 429 })
    : packagesResponse([]));

  const unavailable = await getSupplierCatalogForBrowsing();
  assert.equal(unavailable.freshness, "unavailable");
  assert.equal(unavailable.products, null);
  assert.equal(unavailable.lastSuccessfulRefreshAtMs, null);
  assert.equal(unavailable.snapshotAgeMs, null);
  assert.deepEqual(unavailable.lastRefreshFailure, { code: "rate_limit", failedAtMs: 1000, status: 429 });
  assert.equal((await getSupplierCatalogForCheckout()).catalog, null);
  assert.equal(calls.length, 2);

  rateLimited = false;
  advanceTo(1100);
  const empty = await getSupplierCatalogForBrowsing();
  assert.equal(empty.freshness, "fresh");
  assert.deepEqual(empty.products, []);
  assert.equal(empty.lastRefreshFailure, null);
  assert.equal(calls.length, 4);
});

test("rejects malformed, incomplete and unmappable responses without changing the last successful snapshot", async (context) => {
  const { getSupplierCatalogForBrowsing, advanceTo } = setup(context, { CATPROXIES_CATALOG_MAX_AGE_MS: "500" });
  let datacenterResponse = () => packagesResponse([datacenter]);
  const calls = mockPackages(context, (type) => type === "DatacenterP" ? datacenterResponse() : packagesResponse([ipv6]));
  const initial = await getSupplierCatalogForBrowsing();

  const failures = [
    [1100, () => new Response(`Invalid JSON containing ${apiKey}`), "invalid_response"],
    [1200, () => packagesResponse([], 1), "invalid_response"],
    [1300, () => packagesResponse([{ ...datacenter, bandwidth: 0 }]), "invalid_catalog"],
  ];
  for (const [time, response, code] of failures) {
    advanceTo(time);
    datacenterResponse = response;
    const stale = await getSupplierCatalogForBrowsing();
    assert.equal(stale.freshness, "stale");
    assert.equal(stale.lastSuccessfulRefreshAtMs, 1000);
    assert.deepEqual(stale.products, initial.products);
    assert.equal(stale.lastRefreshFailure.code, code);
    assert.equal(stale.lastRefreshFailure.failedAtMs, time);
    assert.equal(JSON.stringify(stale.lastRefreshFailure).includes(apiKey), false);
  }
  assert.equal(calls.length, 8);
});

test("rejects an invalid freshness policy before requesting supplier data", async (context) => {
  const { getSupplierCatalogForBrowsing } = setup(context, { CATPROXIES_CATALOG_MAX_AGE_MS: "50" });
  const calls = mockPackages(context, () => packagesResponse([]));
  await assert.rejects(getSupplierCatalogForBrowsing(), /maximum age at least the refresh interval/);
  assert.deepEqual(calls, []);
});
