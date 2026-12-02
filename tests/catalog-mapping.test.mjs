import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
delete process.env.PROXY_MARKUP_PERCENT;
const { pricingCatalog } = loadModule("../app/lib/catalog/catalog.server.ts");
const { resolveCheckoutSelection, selectionQuery } = loadModule("../app/lib/catalog/checkout-link.ts");
const { getCheckoutContext } = loadModule("../app/lib/catalog/checkout-context.server.ts");
const {
  getCatProxiesListedPriceBasisCents, mapCatProxiesCatalog: mapCustomerCatalog,
} = loadModule("../app/lib/supplier/catalog-mapping.server.ts");

const listedPricePolicy = "listed-price-provisional";
const mapCatProxiesCatalog = (packages, policy = listedPricePolicy) => mapCustomerCatalog(packages, policy);

const datacenter = {
  id: "supplier-datacenter-package", title: "Supplier Datacenter title", proxyType: "DatacenterP",
  bandwidth: 1000, ips: 1000, speed: 0, days: 30, price: 37, hidden: false,
};
const speed = {
  id: "supplier-ipv6-speed-package", title: "Supplier IPv6 Unlimited title", proxyType: "Ipv6p",
  bandwidth: null, ips: null, speed: 60, days: 7, price: 60, hidden: false,
};
const traffic = {
  id: "supplier-ipv6-traffic-package", title: "Supplier IPv6 Bandwidth title", proxyType: "Ipv6p",
  bandwidth: 100, ips: null, speed: null, days: 30, price: 20, hidden: false,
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

test("uses customer package prices and applies the existing markup and minimum once", () => {
  const catalog = mapCatProxiesCatalog([
    datacenter,
    { ...traffic, price: 8.93 },
    { ...traffic, id: "supplier-below-minimum", bandwidth: 250, price: 8.92 },
    speed,
  ]);
  const datacenterPrice = catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(datacenterPrice.catalogBasePriceCents, 3700);
  assert.equal(datacenterPrice.offer.totalCents, 4144);
  assert.equal(datacenterPrice.markupPercent, "12");
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "100").catalogBasePriceCents, 893);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "100").offer.totalCents, 1000);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "speed", "60.7").offer.totalCents, 6720);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "250"), null);
  assert.deepEqual(catalog.getAvailableProduct("ipv6").variants[1].offers.map(({ id }) => id), ["100"]);
});

test("requires explicit confirmation when a fresh live catalog changes the quoted price", () => {
  const updated = mapCatProxiesCatalog([{ ...datacenter, price: 40 }]);
  const originalQuery = selectionQuery("datacenter", "datacenter", "30.1000.1000", {}, undefined, 4144);
  const changed = getCheckoutContext(originalQuery, updated, "catproxies");

  assert.equal(changed.selection.quote.totalCents, 4480);
  assert.equal(changed.quoteNeedsConfirmation, true);
  assert.equal(changed.quotedTotal, "4144");
  assert.equal(changed.query.get("quoted"), "4480");

  const confirmed = getCheckoutContext(changed.query, updated, "catproxies");
  assert.equal(confirmed.quoteNeedsConfirmation, false);
  assert.equal(confirmed.selection.quote.totalCents, 4480);
});

test("maps the confirmed 69 metered and 18 zero-bandwidth Datacenter packages", () => {
  const days = [1, 7, 30];
  const bandwidths = [250, 1000, 5000];
  const observed = [
    ...Array.from({ length: 69 }, (_, index) => ({
      ...datacenter,
      id: `supplier-metered-${index}`,
      title: `Datacenter ${days[index % days.length]} days`,
      bandwidth: bandwidths[index % bandwidths.length],
      ips: 1000 + index,
      speed: 0,
      days: days[index % days.length],
    })),
    ...Array.from({ length: 18 }, (_, index) => ({
      ...datacenter,
      id: `supplier-unlimited-${index}`,
      title: `Datacenter Unlimited ${days[index % days.length]} days`,
      bandwidth: 0,
      ips: 2000 + index,
      speed: 0,
      days: days[index % days.length],
    })),
  ];
  const catalog = mapCatProxiesCatalog(observed);
  const offers = catalog.getPricingProducts()[0].variants[0].offers;

  assert.equal(offers.length, 87);
  assert.deepEqual([...new Set(offers.map(({ choices }) => choices.duration))].sort((a, b) => Number(a) - Number(b)), ["1", "7", "30"]);
  assert.equal(offers.filter(({ choices }) => choices.bandwidth === "0").length, 18);
  assert.equal(catalog.getOrderCatalogPricing("datacenter", "datacenter", "1.0.2000").supplierPackageId, "supplier-unlimited-0");
});

test("maps zero-speed IPv6 bandwidth packages as traffic without creating live unlimited offers", () => {
  const observed = Array.from({ length: 7 }, (_, index) => ({
    ...traffic,
    id: `supplier-ipv6-traffic-${index}`,
    title: `IPv6 ${index + 1} GB`,
    bandwidth: (index + 1) * 100,
    speed: 0,
  }));
  const catalog = mapCatProxiesCatalog(observed);
  const variants = catalog.getAvailableProduct("ipv6").variants;

  assert.deepEqual(variants.map(({ id }) => id), ["traffic"]);
  assert.deepEqual(variants[0].offers.map(({ id }) => id), observed.map(({ bandwidth }) => String(bandwidth)));
});

test("skips hidden and unsupported products before checking for conflicts", () => {
  const catalog = mapCatProxiesCatalog([
    { ...datacenter, hidden: true, bandwidth: null },
    { ...datacenter, proxyType: "Isp", bandwidth: null },
    { ...traffic, id: "hidden-traffic", bandwidth: 250, hidden: true },
    datacenter,
  ]);
  assert.deepEqual(catalog.getPricingProducts().map(({ id }) => id), ["datacenter"]);
  assert.equal(catalog.getAvailableProduct("ipv6"), undefined);
  assert.equal(catalog.getOrderCatalogPricing("ipv6", "traffic", "250"), null);
});

test("rejects duplicate supplier IDs and different packages with the same internal offer ID", () => {
  assert.throws(() => mapCatProxiesCatalog([datacenter, datacenter]), /duplicate supplier package ID/);
  assert.throws(() => mapCatProxiesCatalog([datacenter, { ...traffic, id: datacenter.id }]), /duplicate supplier package ID/);
  assert.throws(() => mapCatProxiesCatalog([
    speed, { ...speed, id: "conflicting-speed", bandwidth: 0, price: 61 },
  ]), /Duplicate catalog package.*60\.7/);
  assert.throws(() => mapCatProxiesCatalog([
    { ...traffic, price: 8 }, { ...traffic, id: "conflicting-traffic", price: 9 },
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
    { ...datacenter, days: 2 },
    { ...speed, bandwidth: 0, speed: null },
    { ...speed, speed: null },
    { ...speed, speed: 12.5 },
    { ...speed, ips: 10 },
    { ...traffic, speed: -1 },
    { ...traffic, days: 7 },
    { ...traffic, bandwidth: "100.5" },
    { ...traffic, price: 8.925 },
  ]) {
    assert.throws(() => mapCatProxiesCatalog([item]), /invalid package configuration/);
  }
});

test("keeps supplier data private and leaves the temporary catalog active", () => {
  const catalog = mapCatProxiesCatalog([{ ...datacenter, price: 36.73 }, speed, traffic]);
  const privateRecord = catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(privateRecord.supplierPackageId, datacenter.id);
  assert.equal(privateRecord.catalogBasePriceCents, 3673);
  assert.equal(privateRecord.pricingSource, "CATPROXIES_STORE");
  assert.equal(privateRecord.offer.totalCents, 4114);

  const publicJson = JSON.stringify([catalog.getPricingProducts(), catalog.getAvailableProduct("datacenter")]);
  for (const privateValue of [
    ...[datacenter, speed, traffic].flatMap(({ id, title }) => [id, title]),
    "3673", "supplierPackageId", "addOnPriceBasesCents", "catalogBasePriceCents", "markupPercent", "pricingSource", "CATPROXIES_STORE",
  ]) {
    assert.equal(publicJson.includes(privateValue), false, privateValue);
  }
  const active = pricingCatalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.equal(active.supplierPackageId, null);
  assert.equal(active.pricingSource, "TEMPORARY_CATALOG");
  assert.equal(active.offer.totalCents, 4144);
});

test("uses listed package prices and applies Datacenter add-ons before one markup", () => {
  const previousVat = process.env.CATPROXIES_PURCHASE_VAT_PERCENT;
  process.env.CATPROXIES_PURCHASE_VAT_PERCENT = "21";
  try {
    const catalog = mapCatProxiesCatalog([{ ...datacenter, price: 36.73 }, traffic]);
    const record = catalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
    assert.equal(getCatProxiesListedPriceBasisCents(36.73), 3673);
    assert.equal(getCatProxiesListedPriceBasisCents(36.73, 1), 4591.25);
    assert.equal(record.catalogBasePriceCents, 3673);
    assert.equal(record.offer.totalCents, 4114);
    assert.deepEqual(record.offer.percentageTotals, [4114, 5142, 6171, 7199]);

    const ipv6 = catalog.getOrderCatalogPricing("ipv6", "traffic", "100");
    assert.equal(ipv6.catalogBasePriceCents, 2000);
    assert.equal(ipv6.offer.totalCents, 2240);
  } finally {
    if (previousVat === undefined) delete process.env.CATPROXIES_PURCHASE_VAT_PERCENT;
    else process.env.CATPROXIES_PURCHASE_VAT_PERCENT = previousVat;
  }
});

test("requires explicit selection of the provisional listed-price policy", () => {
  assert.throws(() => mapCustomerCatalog([datacenter], null), { issue: "selling price policy" });
});

test("identifies IPv6 unlimited by speed and rejects contradictory Datacenter unlimited metadata", () => {
  assert.ok(mapCatProxiesCatalog([{ ...speed, bandwidth: undefined }]).getOrderCatalogPricing("ipv6", "speed", "60.7"));
  assert.throws(() => mapCatProxiesCatalog([{ ...datacenter, bandwidth: 0 }]), {
    issue: "Datacenter unlimited bandwidth",
  });
  assert.throws(() => mapCatProxiesCatalog([{ ...datacenter, title: "Datacenter Unlimited" }]), {
    issue: "Datacenter unlimited bandwidth",
  });
  assert.throws(() => mapCatProxiesCatalog([{ ...datacenter, title: "Datacenter Unlimited", bandwidth: 250 }]), {
    issue: "Datacenter unlimited bandwidth",
  });
});
