import assert from "node:assert/strict";
import test from "node:test";
import * as pricingModule from "../app/lib/catalog/pricing.ts";
import * as orderRequestModule from "../app/lib/orders/order-request.ts";
import * as orderStoreModule from "../app/lib/orders/order-store.ts";

// tsx may expose TypeScript modules through the CommonJS default export.
const { priceWithMarkup } = pricingModule.default ?? pricingModule;
const { readOrderRequest, validateOrderRequest } = orderRequestModule.default ?? orderRequestModule;
const { findCustomerOrder, listCustomerOrderPage, listCustomerOrders } = orderStoreModule.default ?? orderStoreModule;

// Load the real catalog with its default markup regardless of the shell's configuration.
delete process.env.PROXY_MARKUP_PERCENT;
const catalogModule = await import("../app/lib/catalog/catalog.server.ts");
const { buildCatalog, getHomepageProducts, getPricingProducts, pricingCatalog } = catalogModule.default ?? catalogModule;

const key = "7c0a455b-f22c-4191-9bc5-1a41b56f8928";
const markup = 12;
const option = (id, label) => ({ id, label: id, options: [{ id: label, label }] });
const markupPrice = (cents) => priceWithMarkup(cents, markup);

function form(selection, allocations = {}) {
  const data = new FormData();
  data.set("idempotencyKey", key);
  data.set("selection", selection);
  for (const [country, count] of Object.entries(allocations)) data.set(`allocation.${country}`, count);
  return data;
}

function catalogPlans(product, catalogBasePriceCents) {
  if (!product) return {};
  return {
    [product.id]: product.variants.map(({ offers, ...variant }) => ({
      ...variant,
      offers: offers.map((offer) => ({
        offer,
        supplierPackageId: null,
        catalogBasePriceCents,
        markupPercent: String(markup),
        pricingSource: "TEMPORARY_CATALOG",
      })),
    })),
  };
}

function order(data, product, basePrice) {
  const request = readOrderRequest(data);
  if ("error" in request) return request;
  return validateOrderRequest(request, buildCatalog(catalogPlans(product, basePrice)));
}

function datacenter(ipCount = 1000, basePrice = 3700) {
  const choices = { duration: "30", bandwidth: "1000", ips: String(ipCount) };
  return {
    id: "datacenter",
    variants: [{
      id: "datacenter",
      label: "Datacenter",
      groups: Object.entries(choices).map(([id, label]) => option(id, label)),
      offers: [{ id: `30.1000.${ipCount}`, choices, totalCents: markupPrice(basePrice),
        percentageTotals: [basePrice, basePrice * 1.25, basePrice * 1.5].map(markupPrice) }],
      extras: [
        { id: "concurrency", label: "High concurrency", kind: "percentage", amount: 25, minimumIps: 250 },
        { id: "priority", label: "High priority", kind: "percentage", amount: 25 },
      ],
    }],
  };
}

const ipv6 = {
  id: "ipv6",
  variants: [
    {
      id: "traffic", label: "Per GB", fixedTermDays: 30, groups: [option("traffic", "100")],
      offers: [{ id: "100", choices: { traffic: "100" }, totalCents: markupPrice(2000) }],
    },
    {
      id: "speed", label: "Unlimited", groups: [option("speed", "60"), option("duration", "7")],
      offers: [{ id: "60.7", choices: { speed: "60", duration: "7" }, totalCents: markupPrice(6000) }],
    },
  ],
};

const dc = "product=datacenter&plan=datacenter&offer=30.1000.1000";
const traffic = "product=ipv6&plan=traffic&offer=100";
const speed = "product=ipv6&plan=speed&offer=60.7";

test("looks up private pricing by product, variant and package even after copying the public offer", () => {
  const record = pricingCatalog.getOrderCatalogPricing("datacenter", "datacenter", "30.1000.1000");
  assert.deepEqual(record, {
    productId: "datacenter",
    variantId: "datacenter",
    packageId: "30.1000.1000",
    supplierPackageId: null,
    catalogBasePriceCents: 3700,
    markupPercent: "12",
    pricingSource: "TEMPORARY_CATALOG",
    offer: {
      id: "30.1000.1000",
      choices: { duration: "30", bandwidth: "1000", ips: "1000" },
      totalCents: 4144,
      basis: { amount: 30, unit: "day" },
      percentageTotals: [4144, 5180, 6216, 7252],
    },
  });

  const product = JSON.parse(JSON.stringify(pricingCatalog.getAvailableProduct("datacenter")));
  const variant = product.variants.find(({ id }) => id === "datacenter");
  const offer = variant.offers.find(({ id }) => id === "30.1000.1000");
  assert.notEqual(offer, record.offer);
  assert.deepEqual(offer, record.offer);
  assert.equal(pricingCatalog.getOrderCatalogPricing(product.id, variant.id, offer.id), record);
});

test("rejects unknown, incorrectly scoped and unavailable catalog packages", () => {
  for (const identifiers of [
    ["ipv6", "traffic", "unknown"],
    ["datacenter", "traffic", "100"],
    ["ipv6", "speed", "100"],
    ["residential", "standard", "10"],
    ["datacenter", "datacenter", "1.250.1000"],
  ]) {
    assert.equal(pricingCatalog.getOrderCatalogPricing(...identifiers), null, identifiers.join(" / "));
  }
});

test("fails to build a catalog with conflicting duplicate package identifiers", () => {
  const plans = catalogPlans(datacenter(), 3700);
  const { offers } = plans.datacenter[0];
  const [entry] = offers;
  offers.push({ ...entry, catalogBasePriceCents: 3800, offer: { ...entry.offer, totalCents: 4256 } });
  assert.throws(() => buildCatalog(plans), /Duplicate catalog package \["datacenter","datacenter","30\.1000\.1000"\]/);
});

test("preserves the temporary catalog selling prices and test order pricing snapshots", () => {
  const cases = [
    [form(`${dc}&extra=concurrency:1&extra=priority:1`, { us: "900", de: "100" }), 4144, 3700, 6216],
    [form(traffic), 2240, 2000, 2240],
    [form(speed), 6720, 6000, 6720],
  ];
  for (const [data, publicTotal, basePrice, sellingPrice] of cases) {
    const request = readOrderRequest(data);
    const variant = pricingCatalog.getAvailableProduct(request.product).variants.find(({ id }) => id === request.selection.get("plan"));
    const offer = variant.offers.find(({ id }) => id === request.selection.get("offer"));
    assert.equal(offer.totalCents, publicTotal);

    const { order, error } = validateOrderRequest(request, pricingCatalog);
    assert.ok(order, error);
    assert.deepEqual({
      packageId: order.packageId,
      catalogBasePriceCents: order.catalogBasePriceCents,
      markupPercent: order.markupPercent,
      sellingPriceCents: order.sellingPriceCents,
      pricingSource: order.pricingSource,
      status: order.status,
      currency: order.currency,
    }, {
      packageId: offer.id,
      catalogBasePriceCents: basePrice,
      markupPercent: "12",
      sellingPriceCents: sellingPrice,
      pricingSource: "TEMPORARY_CATALOG",
      status: "TEST",
      currency: "USD",
    });
  }
});

test("keeps private pricing fields out of serialized public catalogs", () => {
  const products = getPricingProducts();
  assert.deepEqual(products.map(({ id }) => id), ["datacenter", "ipv6"]);
  const publicJson = JSON.stringify([products, getHomepageProducts()]);
  for (const field of ["supplierPackageId", "catalogBasePriceCents", "markupPercent", "pricingSource"]) {
    assert.equal(publicJson.includes(`${JSON.stringify(field)}:`), false, field);
  }
});

test("keeps the markup default out of the client pricing module", () => {
  const clientPricing = pricingModule.default ?? pricingModule;
  assert.equal("defaultMarkupPercent" in clientPricing, false);
  assert.equal("sellingPrice" in clientPricing, false);
});

test("customer order reads report a generic error for database failures", async () => {
  const fail = async () => { throw new Error("database error with private query details"); };
  const database = { order: { findFirst: fail, findMany: fail } };
  const error = { message: "Orders are temporarily unavailable. Try again shortly." };

  await assert.rejects(listCustomerOrders(database, key, 3), error);
  await assert.rejects(listCustomerOrderPage(database, key, {}), error);
  await assert.rejects(listCustomerOrderPage(database, key, { after: key }), error);
  await assert.rejects(findCustomerOrder(database, key, key), error);
});

test("uses the supplied catalog snapshot for both the quote and the stored pricing", () => {
  const request = readOrderRequest(form(`${dc}&extra=priority:1`, { us: "1000" }));
  const first = buildCatalog(catalogPlans(datacenter(1000, 3700), 3700));
  const updated = buildCatalog(catalogPlans(datacenter(1000, 4000), 4000));

  for (const [catalog, expectedBase, expectedTotal] of [
    [first, 3700, 5180],
    [updated, 4000, 5600],
    [first, 3700, 5180],
  ]) {
    const { order, error } = validateOrderRequest(request, catalog);
    assert.ok(order, error);
    assert.equal(order.catalogBasePriceCents, expectedBase);
    assert.equal(order.sellingPriceCents, expectedTotal);
  }
});

test("stores a server-calculated test quote and add-on allocation snapshot", () => {
  const data = form(`${dc}&extra=concurrency:1&extra=priority:1`, { us: "900", de: "100" });
  data.set("sellingPriceCents", "1");
  data.set("catalogBasePriceCents", "1");
  data.set("markupPercent", "0");
  data.set("customerId", "a caller cannot choose an owner");
  const result = order(data, datacenter(), 3700).order;
  assert.equal(result.sellingPriceCents, 6216);
  assert.equal(result.catalogBasePriceCents, 3700);
  assert.equal(result.markupPercent, "12");
  assert.equal(result.status, "TEST");
  assert.equal(result.pricingSource, "TEMPORARY_CATALOG");
  assert.equal(result.customerId, undefined);
  assert.deepEqual(result.countryAllocation, { US: 900, DE: 100 });
  assert.deepEqual(result.addOns.map(({ id }) => id), ["concurrency", "priority"]);
});

test("rejects a test order when its quoted total no longer matches the selected catalog", () => {
  const current = order(form(`${dc}&quoted=4144`, { us: "1000" }), datacenter(), 3700);
  const stale = order(form(`${dc}&quoted=4143`, { us: "1000" }), datacenter(), 3700);

  assert.equal(current.order.sellingPriceCents, 4144);
  assert.match(stale.error, /quoted price has changed/i);
});

test("rejects unknown, duplicate, fractional, negative and incorrect allocations", () => {
  for (const allocation of [{}, { us: "999" }, { us: "1001" }, { fr: "1000" }, { us: "1000.5" }, { us: "-1000" }]) {
    assert.match(order(form(dc, allocation), datacenter(), 3700).error, /IP quantity|Allocate exactly/);
  }
  const duplicate = form(dc, { us: "999" });
  duplicate.append("allocation.us", "1");
  assert.match(order(duplicate, datacenter(), 3700).error, /IP quantity/);
});

test("enforces catalog availability, add-on eligibility and the USD minimum", () => {
  const allocation = { us: "1000" };
  for (const selection of [`${dc}&extra=priority:2`, `${dc}&extra=priority:1&extra=priority:1`, `${dc}&extra=unknown:1`,
    dc.replace("offer=30.1000.1000", "offer=unknown")]) {
    assert.match(order(form(selection, allocation), datacenter(), 3700).error, /unavailable/);
  }
  assert.match(order(form(dc, allocation), undefined, 3700).error, /unavailable/);
  assert.match(order(form(dc, allocation), datacenter(1000, 892), 892).error, /unavailable/);
  assert.equal(order(form(dc, allocation), datacenter(1000, 893), 893).order.sellingPriceCents, 1000);
  assert.match(order(form(dc.replace("30.1000.1000", "30.1000.100") + "&extra=concurrency:1", { us: "100" }),
    datacenter(100, 1000), 1000).error, /unavailable/);
  assert.match(readOrderRequest(form("product=mobile&plan=mobile&offer=10")).error, /valid Datacenter or IPv6/);
});

test("validates IPv6 Bandwidth and Unlimited options without accepting Datacenter fields", () => {
  const bandwidth = order(form(traffic), ipv6, 2000).order;
  const unlimited = order(form(speed), ipv6, 6000).order;
  assert.equal(bandwidth.durationDays, 30);
  assert.equal(bandwidth.bandwidthGb, 100);
  assert.equal(bandwidth.sellingPriceCents, 2240);
  assert.equal(unlimited.durationDays, 7);
  assert.equal(unlimited.bandwidthGb, 0);
  assert.equal(unlimited.ipQuantity, null);
  assert.equal(unlimited.sellingPriceCents, 6720);
  assert.match(order(form(speed, { us: "1" }), ipv6, 6000).error, /IP quantity/);
  assert.match(order(form(`${traffic}&extra=priority:1`), ipv6, 2000).error, /unavailable/);
  assert.match(order(form("product=ipv6&plan=speed&offer=100"), ipv6, 2000).error, /unavailable/);
});

test("fingerprints logically equal submissions and distinguishes changed selections", () => {
  const first = readOrderRequest(form(`${dc}&extra=priority:1&extra=concurrency:1`, { us: "900", de: "100" }));
  const retry = readOrderRequest(form("plan=datacenter&extra=concurrency:1&offer=30.1000.1000&product=datacenter&extra=priority:1",
    { de: "100", ca: "0", us: "900" }));
  const changed = readOrderRequest(form(`${dc}&extra=concurrency:1&extra=priority:1`, { us: "899", de: "101" }));
  assert.equal(first.requestFingerprint, retry.requestFingerprint);
  assert.notEqual(first.requestFingerprint, changed.requestFingerprint);
});
