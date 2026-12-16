
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);

delete process.env.PROXY_MARKUP_PERCENT;

const { pricingCatalog } = loadModule(
  "../app/lib/catalog/catalog.server.ts",
);

const { mapCatProxiesCatalog } = loadModule(
  "../app/lib/supplier/catalog-mapping.server.ts",
);

const { validatePayableOrderRequest } = loadModule(
  "../app/lib/orders/payable-order-request.server.ts",
);

const traffic = {
  id: "supplier-ipv6-traffic-package",
  title: "Supplier IPv6 Bandwidth",
  proxyType: "Ipv6p",
  bandwidth: 100,
  ips: null,
  speed: null,
  days: 30,
  price: 20,
  hidden: false,
};

const speed = {
  id: "supplier-ipv6-speed-package",
  title: "Supplier IPv6 Unlimited",
  proxyType: "Ipv6p",
  bandwidth: null,
  ips: null,
  speed: 60,
  days: 7,
  price: 60,
  hidden: false,
};

const datacenter = {
  id: "supplier-datacenter-package",
  title: "Supplier Datacenter",
  proxyType: "DatacenterP",
  bandwidth: 1000,
  ips: 1000,
  speed: 0,
  days: 30,
  price: 37,
  hidden: false,
};

function makeCatalog(packages = [
  traffic,
  speed,
  datacenter,
]) {
  return mapCatProxiesCatalog(
    packages,
    "listed-price-provisional",
  );
}

const trafficSelection =
  "product=ipv6&plan=traffic&offer=100";

const speedSelection =
  "product=ipv6&plan=speed&offer=60.7";

function makeForm(
  selection = `${trafficSelection}&quoted=2240`,
) {
  const form = new FormData();

  form.set("selection", selection);

  form.set(
    "idempotencyKey",
    "7c0a455b-f22c-4191-9bc5-1a41b56f8928",
  );

  return form;
}

test("accepts an IPv6 bandwidth payable order", () => {
  const result = validatePayableOrderRequest(
    makeForm(),
    makeCatalog(),
  );

  assert.ok(result.order, result.error);

  const { order } = result;

  assert.equal(order.productType, "IPV6");
  assert.equal(order.packageId, "100");
  assert.equal(order.mode, "PAYABLE");
  assert.equal(order.status, "AWAITING_PAYMENT");
  assert.equal(order.paymentEnvironment, "SANDBOX");

  assert.equal(
    order.pricingSource,
    "CATPROXIES_LISTED_PRICE",
  );

  assert.equal(
    order.supplierPackageId,
    traffic.id,
  );

  assert.equal(order.durationDays, 30);
  assert.equal(order.bandwidthGb, 100);
  assert.equal(order.catalogBasePriceCents, 2000);
  assert.equal(order.markupPercent, "12");
  assert.equal(order.sellingPriceCents, 2240);
  assert.equal(order.currency, "USD");
  assert.equal(order.ipQuantity, null);
  assert.deepEqual(order.countryAllocation, {});
  assert.deepEqual(order.addOns, []);
});

test("accepts an IPv6 unlimited payable order", () => {
  const result = validatePayableOrderRequest(
    makeForm(`${speedSelection}&quoted=6720`),
    makeCatalog(),
  );

  assert.ok(result.order, result.error);

  assert.equal(result.order.packageId, "60.7");
  assert.equal(result.order.durationDays, 7);
  assert.equal(result.order.bandwidthGb, 0);
  assert.equal(result.order.sellingPriceCents, 6720);
  assert.equal(result.order.supplierPackageId, speed.id);
});

test("ignores browser-supplied pricing and ownership fields", () => {
  const form = makeForm();

  form.set("sellingPriceCents", "1");
  form.set("catalogBasePriceCents", "1");
  form.set("markupPercent", "0");
  form.set("supplierPackageId", "fake-package");
  form.set("customerId", "another-customer");
  form.set("paymentEnvironment", "PRODUCTION");
  form.set("status", "PAID");

  const result = validatePayableOrderRequest(
    form,
    makeCatalog(),
  );

  assert.ok(result.order, result.error);

  assert.equal(result.order.sellingPriceCents, 2240);
  assert.equal(result.order.catalogBasePriceCents, 2000);
  assert.equal(result.order.markupPercent, "12");
  assert.equal(result.order.supplierPackageId, traffic.id);
  assert.equal(result.order.customerId, undefined);
  assert.equal(result.order.paymentEnvironment, "SANDBOX");
  assert.equal(result.order.status, "AWAITING_PAYMENT");
});

test("rejects missing or manipulated price confirmation", () => {
  const catalog = makeCatalog();
  for (const selection of [trafficSelection, `${trafficSelection}&quoted=1`]) {
    const result = validatePayableOrderRequest(makeForm(selection), catalog);
    assert.match(result.error, /quoted price has changed/i);
  }
});

test("rejects a changed supplier price", () => {
  const catalog = makeCatalog([
    { ...traffic, price: 25 },
  ]);

  const result = validatePayableOrderRequest(
    makeForm(),
    catalog,
  );

  assert.match(result.error, /quoted price has changed/i);
});

test("accepts an exactly ten dollar selling price", () => {
  const catalog = makeCatalog([
    { ...traffic, price: 8.93 },
  ]);

  const result = validatePayableOrderRequest(
    makeForm(`${trafficSelection}&quoted=1000`),
    catalog,
  );

  assert.ok(result.order, result.error);
  assert.equal(result.order.sellingPriceCents, 1000);
});

test("rejects packages below the minimum selling price", () => {
  const catalog = makeCatalog([
    { ...traffic, price: 8.92 },
    datacenter,
  ]);

  const result = validatePayableOrderRequest(
    makeForm(`${trafficSelection}&quoted=999`),
    catalog,
  );

  assert.match(result.error, /unavailable/i);
});

test("rejects temporary catalog payable orders", () => {
  const result = validatePayableOrderRequest(
    makeForm(),
    pricingCatalog,
  );

  assert.match(result.error, /supplier pricing/i);
});

test("rejects hidden, unknown and incorrectly scoped supplier packages", () => {
  const catalog = makeCatalog();
  const hiddenCatalog = makeCatalog([{ ...traffic, hidden: true }, speed]);
  for (const [form, source] of [
    [makeForm(), hiddenCatalog],
    [makeForm("product=ipv6&plan=traffic&offer=unknown&quoted=2240"), catalog],
    [makeForm("product=ipv6&plan=speed&offer=100&quoted=2240"), catalog],
  ]) {
    assert.match(validatePayableOrderRequest(form, source).error, /unavailable/i);
  }
});

test("snapshots a Datacenter allocation and add-on at the confirmed listed price", () => {
  const catalog = makeCatalog([{ ...datacenter, price: 37.06 }]);
  const selection = "product=datacenter&plan=datacenter&offer=30.1000.1000&extra=priority:1";
  const form = makeForm(`${selection}&quoted=5188`);
  form.set("allocation.us", "600");
  form.set("allocation.br", "400");

  const { order, error } = validatePayableOrderRequest(form, catalog);
  assert.ok(order, error);
  assert.equal(order.productType, "DATACENTER");
  assert.equal(order.supplierPackageId, datacenter.id);
  assert.equal(order.paymentEnvironment, "SANDBOX");
  assert.equal(order.ipQuantity, 1000);
  assert.deepEqual(order.countryAllocation, { US: 600, BR: 400 });
  assert.deepEqual(order.addOns, [{ id: "priority", label: "High priority", percent: 25, count: 1 }]);
  assert.equal(order.catalogBasePriceCents, 3706);
  assert.equal(order.sellingPriceCents, 5188);

  form.set("selection", `${selection}&quoted=5189`);
  assert.equal(validatePayableOrderRequest(form, catalog).priceChanged, true);
  form.set("selection", `${selection}&quoted=5188`);
  form.set("allocation.br", "399");
  assert.match(validatePayableOrderRequest(form, catalog).error, /allocate exactly 1,000/i);
});

test("Datacenter enforces package options, add-on limits and the $10 minimum", () => {
  const selection = "product=datacenter&plan=datacenter&offer=30.1000.100";
  const form = makeForm(`${selection}&quoted=1000`);
  form.set("allocation.us", "100");
  const plan = { ...datacenter, ips: 100, price: 8.93 };
  const catalog = makeCatalog([plan]);

  assert.equal(validatePayableOrderRequest(form, catalog).order?.sellingPriceCents, 1000);

  form.set("selection", `${selection}&quoted=999`);
  assert.match(validatePayableOrderRequest(form, makeCatalog([{ ...plan, price: 8.92 }])).error, /unavailable/i);

  for (const invalid of [
    selection.replace("plan=datacenter", "plan=traffic"),
    selection.replace("offer=30.1000.100", "offer=7.1000.100"),
    `${selection}&extra=priority:2`,
    `${selection}&extra=priority:1&extra=priority:1`,
    `${selection}&extra=concurrency:1`,
    `${selection}&extra=unknown:1`,
  ]) {
    form.set("selection", `${invalid}&quoted=1250`);
    assert.match(validatePayableOrderRequest(form, catalog).error, /unavailable/i);
  }
});

test("rejects IPv6 orders containing country allocations", () => {
  const catalog = makeCatalog();
  for (const quantity of ["10", "0", ""]) {
    const form = makeForm();
    form.set("allocation.us", quantity);
    assert.match(validatePayableOrderRequest(form, catalog).error, /IP quantity/i);
  }
});

test("rejects unsupported IPv6 add-ons", () => {
  const result = validatePayableOrderRequest(
    makeForm(
      `${trafficSelection}&quoted=2240&extra=priority:1`,
    ),
    makeCatalog(),
  );

  assert.match(result.error, /invalid IPv6 package configuration/i);
});

test("rejects duplicate checkout query parameters", () => {
  const catalog = makeCatalog();
  for (const duplicate of ["product=ipv6", "plan=traffic", "offer=100", "quoted=1"]) {
    const form = makeForm(`${trafficSelection}&quoted=2240&${duplicate}`);
    assert.match(validatePayableOrderRequest(form, catalog).error, /valid Datacenter or IPv6/i);
  }
});

test("rejects duplicate selection and idempotency form fields", () => {
  const catalog = makeCatalog();
  for (const field of ["selection", "idempotencyKey"]) {
    const form = makeForm();
    form.append(field, form.get(field));
    assert.match(validatePayableOrderRequest(form, catalog).error, /choose a valid|reopen the checkout/i);
  }
});

test("rejects malformed markup and prices inconsistent with the listed price and markup", () => {
  const catalog = makeCatalog();
  for (const overrides of [
    { markupPercent: "13" },
    { markupPercent: "0xc" },
    { catalogBasePriceCents: 2100 },
  ]) {
    const invalidCatalog = {
      ...catalog,
      getOrderCatalogPricing(...args) {
        const pricing = catalog.getOrderCatalogPricing(...args);
        return pricing ? { ...pricing, ...overrides } : null;
      },
    };
    assert.match(validatePayableOrderRequest(makeForm(), invalidCatalog).error, /invalid selling price/i);
  }
});
const { simulateSupplierPurchase } = loadModule(
  "../app/lib/fulfillment/mock-supplier.server.ts",
);

const fulfillmentOrderId =
  "7c0a455b-f22c-4191-9bc5-1a41b56f8928";

function simulateOrder(order) {
  return simulateSupplierPurchase({
    orderId: fulfillmentOrderId,
    executionMode: "SIMULATED",
    purchaseSnapshot: order,
  });
}

test("simulates an IPv6 bandwidth purchase", (t) => {
  t.mock.method(globalThis, "fetch", () => {
    assert.fail("Unexpected network request");
  });

  const { order, error } =
    validatePayableOrderRequest(
      makeForm(),
      makeCatalog(),
    );

  assert.ok(order, error);

  const result = simulateOrder(order);

  assert.equal(result.executionMode, "SIMULATED");
  assert.equal(result.purchase.productType, "IPV6");
  assert.equal(result.purchase.variantId, "traffic");
  assert.equal(result.purchase.bandwidthGb, 100);
  assert.equal(result.purchase.speedMbps, null);
  assert.equal(
    result.purchase.supplierPackageId,
    traffic.id,
  );

  assert.deepEqual(simulateOrder(order), result);
});

test("simulates an IPv6 unlimited purchase", () => {
  const { order, error } =
    validatePayableOrderRequest(
      makeForm(`${speedSelection}&quoted=6720`),
      makeCatalog(),
    );

  assert.ok(order, error);

  const result = simulateOrder(order);

  assert.equal(result.purchase.variantId, "speed");
  assert.equal(result.purchase.speedMbps, 60);
  assert.equal(result.purchase.durationDays, 7);
  assert.equal(result.purchase.bandwidthGb, 0);
});

test("simulates a Datacenter purchase with allocation", () => {
  const catalog = makeCatalog([
    { ...datacenter, price: 37.06 },
  ]);

  const form = makeForm(
    "product=datacenter&plan=datacenter" +
    "&offer=30.1000.1000&extra=priority:1" +
    "&quoted=5188",
  );

  form.set("allocation.us", "600");
  form.set("allocation.br", "400");

  const { order, error } =
    validatePayableOrderRequest(form, catalog);

  assert.ok(order, error);

  const result = simulateOrder(order);

  assert.equal(
    result.purchase.productType,
    "DATACENTER",
  );

  assert.equal(result.purchase.ipQuantity, 1000);

  assert.deepEqual(
    result.purchase.countryAllocation,
    { US: 600, BR: 400 },
  );

  assert.deepEqual(
    result.purchase.addOnIds,
    ["priority"],
  );
  assert.throws(() => simulateOrder({ ...order, addOns: [{ id: "unavailable", count: 1, percent: 25 }] }),
    /Invalid fulfillment snapshot/);
  assert.throws(() => simulateOrder({ ...order,
    packageId: "30.1000.100", ipQuantity: 100, countryAllocation: { US: 100 },
    addOns: [{ id: "concurrency", count: 1, percent: 25 }],
  }), /Invalid fulfillment snapshot/);
});

test("simulated fulfillment rejects invalid snapshots", () => {
  const { order, error } =
    validatePayableOrderRequest(
      makeForm(),
      makeCatalog(),
    );

  assert.ok(order, error);

  for (const overrides of [
    { supplierPackageId: null },
    { supplierPackageId: "" },
    { pricingSource: "TEMPORARY_CATALOG" },
    { sellingPriceCents: 1 },
    { sellingPriceCents: 2241 },
    { markupPercent: "0" },
    { durationDays: -1 },
    { bandwidthGb: -100 },
    { countryAllocation: { US: 100 } },
    { ipQuantity: 100 },
    { productType: "RESIDENTIAL" },
    { configuration: {} },
  ]) {
    assert.throws(
      () => simulateOrder({ ...order, ...overrides }),
      /Invalid fulfillment snapshot/,
    );
  }
});

test("simulated fulfillment blocks real purchasing mode", () => {
  const { order, error } =
    validatePayableOrderRequest(
      makeForm(),
      makeCatalog(),
    );

  assert.ok(order, error);

  assert.throws(
    () => simulateSupplierPurchase({
      orderId: fulfillmentOrderId,
      executionMode: "LIVE",
      purchaseSnapshot: order,
    }),
    /Only simulated fulfillment is supported/,
  );
});

test("simulated fulfillment rejects an invalid order ID", () => {
  assert.throws(
    () => simulateSupplierPurchase({
      orderId: "invalid",
      executionMode: "SIMULATED",
      purchaseSnapshot: {},
    }),
    /Invalid fulfillment order ID/,
  );
});
