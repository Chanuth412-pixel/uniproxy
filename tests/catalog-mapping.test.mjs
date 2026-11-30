import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
delete process.env.PROXY_MARKUP_PERCENT;
const { pricingCatalog } = loadModule("../app/lib/catalog/catalog.server.ts");
const { resolveCheckoutSelection, selectionQuery } = loadModule("../app/lib/catalog/checkout-link.ts");
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");

const datacenter = {
  packageId: "supplier-datacenter-package", title: "Supplier Datacenter title", proxyType: "DatacenterP",
  bandwidth: "1000", ips: 1000, speed: null, days: 30, resellerPrice: 37, hidden: false,
};
const speed = {
  packageId: "supplier-ipv6-speed-package", title: "Supplier IPv6 Unlimited title", proxyType: "Ipv6p",
  bandwidth: "0", ips: null, speed: 60, days: 7, resellerPrice: 60, hidden: false,
};
const traffic = {
  packageId: "supplier-ipv6-traffic-package", title: "Supplier IPv6 Bandwidth title", proxyType: "Ipv6p",
  bandwidth: 100, ips: null, speed: null, days: 30, resellerPrice: 20, hidden: false,
};

test("maps the documented packages to stable catalog identifiers and checkout choices", () => {
  const catalog = mapCatProxiesCatalog([traffic, datacenter, speed]);
  const products = catalog.getPricingProducts();
  assert.deepEqual(products.map(({ id, variants }) => [
    id, variants.map((variant) => [variant.id, variant.offers.map((offer) => [offer.id, offer.choices])]),
  ]), [
    ["datacenter", [["datacenter", [["30.1000.1000", { duration: "30", bandwidth: "1000", ips: "1000" }]]]]],
    ["ipv6", [
      ["speed", [["60.7", { speed: "60", duration: "7" }]]],
      ["traffic", [["100", { traffic: "100" }]]],
    ]],
  ]);
  assert.equal(products[1].variants[1].fixedTermDays, 30);
  assert.deepEqual(mapCatProxiesCatalog([speed, datacenter, traffic]).getPricingProducts(), products);

  const query = selectionQuery("datacenter", "datacenter", "30.1000.1000", { priority: 1, whitelist: 1 });
  const selection = resolveCheckoutSelection(products[0], query);
  assert.equal(selection.quote.totalCents, 6216);
});

test("uses reseller cost and applies the existing markup and minimum once", () => {
  const catalog = mapCatProxiesCatalog([
    { ...datacenter, originalPrice: 100 },
    { ...traffic, resellerPrice: 8.93 },
    { ...traffic, packageId: "supplier-below-minimum", bandwidth: 250, resellerPrice: 8.92 },
    speed,
  ]);
  const datacenterPrice = catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(datacenterPrice.catalogBasePriceCents, 3700);
  assert.equal(datacenterPrice.offer.totalCents, 4144);
  assert.equal(datacenterPrice.markupPercent, "12");
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "100").offer.totalCents, 1000);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "speed", "60.7").offer.totalCents, 6720);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "250"), null);
  assert.deepEqual(catalog.getAvailableProduct("ipv6").variants[1].offers.map(({ id }) => id), ["100"]);
});

test("skips hidden and unsupported products before checking for conflicts", () => {
  const catalog = mapCatProxiesCatalog([
    { ...datacenter, hidden: true, bandwidth: null },
    { ...datacenter, proxyType: "Isp", bandwidth: null },
    { ...traffic, packageId: "hidden-traffic", bandwidth: 250, hidden: true },
    datacenter,
  ]);
  assert.deepEqual(catalog.getPricingProducts().map(({ id }) => id), ["datacenter"]);
  assert.equal(catalog.getAvailableProduct("ipv6"), undefined);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "250"), null);
});

test("rejects duplicate supplier IDs and different packages with the same internal offer ID", () => {
  assert.throws(() => mapCatProxiesCatalog([datacenter, datacenter]), /duplicate supplier package ID/);
  assert.throws(() => mapCatProxiesCatalog([datacenter, { ...traffic, packageId: datacenter.packageId }]), /duplicate supplier package ID/);
  assert.throws(() => mapCatProxiesCatalog([
    speed, { ...speed, packageId: "conflicting-speed", bandwidth: 0, resellerPrice: 61 },
  ]), /Duplicate catalog package.*60\.7/);
  assert.throws(() => mapCatProxiesCatalog([
    { ...traffic, resellerPrice: 8 }, { ...traffic, packageId: "conflicting-traffic", resellerPrice: 9 },
  ]), /Duplicate catalog package/);
});

test("rejects unknown visibility, ambiguous nullable fields and unrepresentable terms or prices", () => {
  for (const item of [
    { ...datacenter, hidden: undefined },
    { ...datacenter, bandwidth: null },
    { ...datacenter, bandwidth: 0 },
    { ...datacenter, ips: null },
    { ...datacenter, speed: 500 },
    { ...datacenter, days: 0 },
    { ...speed, bandwidth: null },
    { ...speed, speed: null },
    { ...speed, speed: 0 },
    { ...speed, ips: 10 },
    { ...traffic, speed: 60 },
    { ...traffic, days: 7 },
    { ...traffic, bandwidth: "100.5" },
    { ...traffic, resellerPrice: 8.925 },
  ]) {
    assert.throws(() => mapCatProxiesCatalog([item]), /invalid package configuration/);
  }
});

test("keeps supplier data private and leaves the temporary catalog active", () => {
  const catalog = mapCatProxiesCatalog([{ ...datacenter, resellerPrice: 36.73 }, speed, traffic]);
  const privateRecord = catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(privateRecord.supplierPackageId, datacenter.packageId);
  assert.equal(privateRecord.catalogBasePriceCents, 3673);
  assert.equal(privateRecord.pricingSource, "CATPROXIES_STORE");
  assert.equal(privateRecord.offer.totalCents, 4114);

  const publicJson = JSON.stringify([catalog.getPricingProducts(), catalog.getAvailableProduct("datacenter")]);
  for (const privateValue of [
    ...[datacenter, speed, traffic].flatMap(({ packageId, title }) => [packageId, title]),
    "3673", "supplierPackageId", "resellerPrice", "catalogBasePriceCents", "markupPercent", "pricingSource", "CATPROXIES_STORE",
  ]) {
    assert.equal(publicJson.includes(privateValue), false, privateValue);
  }
  const active = pricingCatalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(active.supplierPackageId, null);
  assert.equal(active.pricingSource, "TEMPORARY_CATALOG");
  assert.equal(active.offer.totalCents, 4144);
});
