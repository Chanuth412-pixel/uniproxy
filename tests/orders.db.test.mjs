import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import * as prismaModule from "../app/generated/prisma/client.ts";
import * as orderStoreModule from "../app/lib/orders/order-store.ts";

const { PrismaClient } = prismaModule.default ?? prismaModule;
const { findCustomerOrder, findOrderSubmission, listCustomerOrderPage, listCustomerOrders, saveTestOrder } = orderStoreModule.default ?? orderStoreModule;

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
