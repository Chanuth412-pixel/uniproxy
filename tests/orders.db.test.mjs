import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import * as prismaModule from "../app/generated/prisma/client.ts";
import * as orderStoreModule from "../app/lib/orders/order-store.ts";

const { PrismaClient } = prismaModule.default ?? prismaModule;
const { findCustomerOrder, findOrderSubmission, listCustomerOrderPage, listCustomerOrders, savePayableOrder, saveTestOrder } = orderStoreModule.default ?? orderStoreModule;

const order = {
  productType: "IPV6",
  packageId: "100",
  packageName: "100 GB",
  configuration: { variantId: "traffic", variantName: "Per GB", options: [] },
  durationDays: 30,
  bandwidthGb: 100,
  ipQuantity: null,
  countryAllocation: {},
  addOns: [],
  catalogBasePriceCents: 2000,
  markupPercent: "12",
  sellingPriceCents: 2240,
  currency: "USD",
  status: "TEST",
  pricingSource: "TEMPORARY_CATALOG",
};

const loadModule = createRequire(import.meta.url);
delete process.env.PROXY_MARKUP_PERCENT;
process.env.UNIPROXY_CUSTOMER_MODE = "testing";
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");
const { validatePayableOrderRequest } = loadModule("../app/lib/orders/payable-order-request.server.ts");

function payableFixture(idempotencyKey, {
  supplierPackageId = "supplier-ipv6-traffic-package", price = 20, quoted = 2240,
  bandwidth = order.bandwidthGb, claimedCustomerId,
} = {}) {
  const catalog = mapCatProxiesCatalog([{
    id: supplierPackageId, title: "Supplier IPv6 Bandwidth", proxyType: "Ipv6p",
    bandwidth, ips: null, speed: null, days: order.durationDays, price, hidden: false,
  }], "listed-price-provisional");
  const form = new FormData();
  form.set("idempotencyKey", idempotencyKey);
  form.set("selection", `product=ipv6&plan=traffic&offer=${bandwidth}&quoted=${quoted}`);
  if (claimedCustomerId) form.set("customerId", claimedCustomerId);
  const validated = validatePayableOrderRequest(form, catalog);
  assert.ok(validated.order, validated.error);
  return validated;
}

async function withOrderCustomers(run) {
  const connectionString = process.env.ORDER_TEST_DATABASE_URL;
  assert.ok(connectionString, "Set ORDER_TEST_DATABASE_URL to a migrated test database.");

  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const customerA = randomUUID();
  const customerB = randomUUID();
  try {
    await db.user.createMany({ data: [customerA, customerB].map((id) => ({
      id, email: `${id}@orders.test`, passwordHash: "disabled-test-account",
    })) });

    await run(db, customerA, customerB);
  } finally {
    try {
      await db.order.deleteMany({ where: { customerId: { in: [customerA, customerB] } } });
      await db.user.deleteMany({ where: { id: { in: [customerA, customerB] } } });
    } finally {
      await db.$disconnect();
    }
  }
}

test("a successful order insert returns its generated ID without a receipt lookup", async () => {
  const customerId = randomUUID();
  const submission = { idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64) };
  let insertedId;
  const db = { order: {
    async createMany({ data, skipDuplicates }) {
      assert.equal(skipDuplicates, true);
      assert.equal(data.customerId, customerId);
      assert.equal(data.idempotencyKey, submission.idempotencyKey);
      assert.equal(data.requestFingerprint, submission.requestFingerprint);
      assert.ok(data.id);
      insertedId = data.id;
      return { count: 1 };
    },
    findUnique: () => assert.fail("a successful insert needs no receipt lookup"),
  } };

  assert.deepEqual(await saveTestOrder(db, customerId, submission, order), { id: insertedId });
});

test("PostgreSQL enforces customer-scoped idempotency and order access", async () => {
  await withOrderCustomers(async (db, customerA, customerB) => {
    const submission = { idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64) };
    const [first, retry] = await Promise.all([
      saveTestOrder(db, customerA, submission, order),
      saveTestOrder(db, customerA, submission, order),
    ]);
    assert.ok(first.id);
    assert.deepEqual(retry, first);
    assert.deepEqual(await findOrderSubmission(db, customerA, submission), first);
    assert.match((await saveTestOrder(db, customerA, { ...submission, requestFingerprint: "b".repeat(64) }, order)).error, /already been submitted/);
    assert.equal(await findOrderSubmission(db, customerB, submission), null);
    assert.equal(await db.order.count({ where: { customerId: customerA } }), 1);

    const other = await saveTestOrder(db, customerB, submission, order);
    assert.ok(other.id);
    assert.notEqual(other.id, first.id);
    assert.equal((await findCustomerOrder(db, customerA, first.id)).status, "TEST");
    assert.equal(await findCustomerOrder(db, customerA, other.id), null);
    assert.equal(await findCustomerOrder(db, customerB, first.id), null);
    assert.equal(await findCustomerOrder(db, customerA, "invalid-id"), null);
    assert.deepEqual((await listCustomerOrders(db, customerA)).map(({ id }) => id), [first.id]);
    assert.deepEqual((await listCustomerOrders(db, customerB)).map(({ id }) => id), [other.id]);

    const concurrentKey = randomUUID();
    const competing = ["a", "b"].map((fingerprint) => ({ idempotencyKey: concurrentKey, requestFingerprint: fingerprint.repeat(64) }));
    const results = await Promise.all(competing.map((attempt) => saveTestOrder(db, customerA, attempt, order)));
    assert.equal(results.filter(({ id }) => id).length, 1);
    assert.match(results.find(({ error }) => error)?.error, /already been submitted/);
    assert.equal(await db.order.count({ where: { customerId: customerA, idempotencyKey: concurrentKey } }), 1);
    assert.deepEqual(await Promise.all(competing.map((attempt) => findOrderSubmission(db, customerA, attempt))), results);
  });
});

test("sandbox payable orders preserve the validated snapshot and deduplicate per customer", async () => {
  await withOrderCustomers(async (db, customerA, customerB) => {
    const { request, order: payable } = payableFixture(randomUUID(), { claimedCustomerId: customerB });
    const [first, retry] = await Promise.all([
      savePayableOrder(db, customerA, request, payable),
      savePayableOrder(db, customerA, request, payable),
    ]);
    assert.ok(first.id);
    assert.deepEqual(retry, first);
    assert.equal(await db.order.count({ where: { customerId: customerA } }), 1);

    const stored = await db.order.findUniqueOrThrow({ where: { id: first.id }, include: { payment: true } });
    assert.equal(stored.customerId, customerA);
    assert.equal(stored.idempotencyKey, request.idempotencyKey);
    assert.equal(stored.requestFingerprint, request.requestFingerprint);
    assert.equal(stored.supplierOrderId, null);
    assert.equal(stored.payment, null);
    for (const [field, value] of Object.entries(payable)) {
      assert.deepEqual(field === "markupPercent" ? stored[field].toString() : stored[field], value, field);
    }

    const other = await savePayableOrder(db, customerB, request, payable);
    assert.ok(other.id);
    assert.notEqual(other.id, first.id);
    assert.equal(await findCustomerOrder(db, customerA, other.id), null);
    assert.equal(await findCustomerOrder(db, customerB, first.id), null);
  });
});

test("sandbox payable Datacenter orders persist package details and reject allocation changes on retry", async () => {
  await withOrderCustomers(async (db, customerA, customerB) => {
    const supplierPackageId = "supplier-datacenter-package";
    const catalog = mapCatProxiesCatalog([{
      id: supplierPackageId, title: "Supplier Datacenter", proxyType: "DatacenterP",
      bandwidth: 1000, ips: 1000, speed: null, days: 30, price: 37, hidden: false,
    }], "listed-price-provisional");
    const form = new FormData();
    form.set("idempotencyKey", randomUUID());
    form.set("selection", "product=datacenter&plan=datacenter&offer=30.1000.1000&extra=priority:1&quoted=5180");
    form.set("allocation.us", "600");
    form.set("allocation.br", "400");

    const validated = validatePayableOrderRequest(form, catalog);
    assert.ok(validated.order, validated.error);
    const receipt = await savePayableOrder(db, customerA, validated.request, validated.order);
    assert.ok(receipt.id);
    assert.deepEqual(await findOrderSubmission(db, customerA, validated.request, validated.order), receipt);
    assert.equal(await findCustomerOrder(db, customerB, receipt.id), null);

    const stored = await db.order.findUniqueOrThrow({ where: { id: receipt.id } });
    for (const [field, value] of Object.entries(validated.order)) {
      assert.deepEqual(field === "markupPercent" ? stored[field].toString() : stored[field], value, field);
    }
    assert.equal(stored.supplierOrderId, null);

    form.set("allocation.us", "599");
    form.set("allocation.br", "401");
    const retry = validatePayableOrderRequest(form, catalog);
    assert.ok(retry.order, retry.error);
    assert.match((await savePayableOrder(db, customerA, retry.request, retry.order)).error, /already been submitted/);
    assert.deepEqual(await db.order.findUniqueOrThrow({ where: { id: receipt.id } }), stored);
  });
});

test("sandbox payable retries reject changed options, prices, suppliers and order modes", async () => {
  await withOrderCustomers(async (db, customerA) => {
    const key = randomUUID();
    const first = payableFixture(key);
    const receipt = await savePayableOrder(db, customerA, first.request, first.order);
    assert.ok(receipt.id);
    const where = { id: receipt.id };
    const stored = await db.order.findUniqueOrThrow({ where });

    for (const overrides of [
      { price: 25, quoted: 2800 },
      { supplierPackageId: "replacement-ipv6-package" },
      { bandwidth: 200 },
    ]) {
      const retry = payableFixture(key, overrides);
      assert.match((await savePayableOrder(db, customerA, retry.request, retry.order)).error, /already been submitted/);
    }
    assert.match((await findOrderSubmission(db, customerA, first.request)).error, /already been submitted/);
    assert.match((await saveTestOrder(db, customerA, first.request, order)).error, /already been submitted/);
    assert.deepEqual(await db.order.findUniqueOrThrow({ where }), stored);

    const second = payableFixture(randomUUID());
    const testReceipt = await saveTestOrder(db, customerA, second.request, order);
    assert.ok(testReceipt.id);
    const testWhere = { id: testReceipt.id };
    const testOrder = await db.order.findUniqueOrThrow({ where: testWhere });
    assert.match((await savePayableOrder(db, customerA, second.request, second.order)).error, /already been submitted/);
    assert.deepEqual(await db.order.findUniqueOrThrow({ where: testWhere }), testOrder);
    assert.equal(await db.order.count({ where: { customerId: customerA } }), 2);
  });
});

test("sandbox payable concurrent submissions with different prices leave one winning snapshot", async () => {
  await withOrderCustomers(async (db, customerA) => {
    const idempotencyKey = randomUUID();
    const attempts = [payableFixture(idempotencyKey), payableFixture(idempotencyKey, { price: 25, quoted: 2800 })];
    const results = await Promise.all(attempts.map(({ request, order }) => savePayableOrder(db, customerA, request, order)));
    assert.equal(results.filter(({ id }) => id).length, 1);
    assert.match(results.find(({ error }) => error)?.error, /already been submitted/);
    const winner = results.findIndex(({ id }) => id);
    const stored = await db.order.findUniqueOrThrow({ where: { customerId_idempotencyKey: { customerId: customerA, idempotencyKey } } });
    assert.equal(stored.id, results[winner].id);
    assert.equal(stored.catalogBasePriceCents, attempts[winner].order.catalogBasePriceCents);
    assert.equal(stored.sellingPriceCents, attempts[winner].order.sellingPriceCents);
  });
});

test("order history paginates in both directions and breaks timestamp ties by ID", async () => {
  await withOrderCustomers(async (db, customerA, customerB) => {
    const newDate = new Date("2026-01-02T00:00:00.000Z");
    const oldDate = new Date("2026-01-01T00:00:00.000Z");
    function makeRow(customerId, createdAt) {
      const id = randomUUID();
      return { ...order, id, reference: `UP-${id.replaceAll("-", "").toUpperCase()}`, customerId, createdAt,
        idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64) };
    }

    assert.deepEqual(await listCustomerOrderPage(db, customerA, {}), { orders: [], newerCursor: undefined, olderCursor: undefined });
    const newerOrders = Array.from({ length: 25 }, () => makeRow(customerA, newDate));
    const olderOrders = Array.from({ length: 20 }, () => makeRow(customerA, oldDate));
    const foreignOrder = makeRow(customerB, newDate);
    await db.order.createMany({ data: [...olderOrders, foreignOrder, ...newerOrders] });

    const ids = (orders) => orders.map(({ id }) => id);
    const expected = [...ids(newerOrders).sort().reverse(), ...ids(olderOrders).sort().reverse()];
    const first = await listCustomerOrderPage(db, customerA, {});
    assert.deepEqual(ids(first.orders), expected.slice(0, 20));
    assert.equal(first.newerCursor, undefined);
    assert.equal(first.olderCursor, expected[19]);

    const second = await listCustomerOrderPage(db, customerA, { after: first.olderCursor });
    assert.deepEqual(ids(second.orders), expected.slice(20, 40));
    assert.equal(second.newerCursor, expected[20]);
    assert.equal(second.olderCursor, expected[39]);

    const third = await listCustomerOrderPage(db, customerA, { after: second.olderCursor });
    assert.deepEqual(ids(third.orders), expected.slice(40));
    assert.equal(third.newerCursor, expected[40]);
    assert.equal(third.olderCursor, undefined);
    assert.deepEqual(await listCustomerOrderPage(db, customerA, { before: third.newerCursor }), second);
    assert.deepEqual(await listCustomerOrderPage(db, customerA, { before: second.newerCursor }), first);

    const other = await listCustomerOrderPage(db, customerB, {});
    assert.deepEqual(ids(other.orders), [foreignOrder.id]);
    assert.equal(other.olderCursor, undefined);
    for (const search of [
      { after: "" }, { before: "not-a-uuid" }, { after: [first.olderCursor, first.olderCursor] },
      { after: first.olderCursor, before: second.newerCursor }, { after: randomUUID() },
      { after: foreignOrder.id }, { before: foreignOrder.id }, { before: expected[0] }, { after: expected.at(-1) },
    ]) {
      assert.equal(await listCustomerOrderPage(db, customerA, search), null, JSON.stringify(search));
    }
    assert.equal(await listCustomerOrderPage(db, customerB, { after: first.olderCursor }), null);
    assert.deepEqual(ids(await listCustomerOrders(db, customerA, 3)), expected.slice(0, 3));
  });
});
