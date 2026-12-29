
import test from "node:test";
import assert from "node:assert/strict";

import * as workerModule
  from "../app/lib/payments/settlement-worker.server.ts";

const { processSandboxSettlementBatch } =
  workerModule.default ?? workerModule;

function setupEnvironment(t, overrides = {}) {
  const settings = {
    UNIPROXY_CUSTOMER_MODE: "testing",
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    ...overrides,
  };

  const previous = {};

  for (const [key, value] of Object.entries(settings)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }

  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

function makeEvent(id) {
  return {
    id,
    receivedAt: new Date("2026-12-04T00:00:00Z"),
  };
}

function makeDatabase(events = []) {
  const queries = [];
  const updates = [];

  const database = {
    paymentEvent: {
      async findMany(query) {
        queries.push(query);
        return events;
      },
      async updateMany(query) {
        updates.push(query);
        return { count: 1 };
      },
    },
  };

  return { database, queries, updates };
}

test("settles eligible payments", async (t) => {
  setupEnvironment(t);

  const { database } = makeDatabase([
    makeEvent("event-1"),
    makeEvent("event-2"),
  ]);

  const result = await processSandboxSettlementBatch(
    database,
    {},
    async () => ({ status: "settled" }),
  );

  assert.equal(result.scanned, 2);
  assert.equal(result.settled, 2);
  assert.equal(result.failed, 0);
});

test("selects only eligible sandbox order payments", async (t) => {
  setupEnvironment(t);

  const { database, queries } = makeDatabase();

  await processSandboxSettlementBatch(database);

  assert.equal(queries.length, 1);

  const query = queries[0];
  const where = query.where;

  assert.equal(where.environment, "SANDBOX");
  assert.equal(where.source, "RECONCILIATION");
  assert.equal(where.processingStatus, "PENDING");

  assert.deepEqual(where.payload, {
    path: ["payment_status"],
    equals: "finished",
  });

  const provider = where.providerPayment.is;
  const attempt = provider.attempt;
  const payment = attempt.payment;
  const order = payment.order.is;

  assert.equal(provider.environment, "SANDBOX");
  assert.equal(attempt.environment, "SANDBOX");
  assert.equal(attempt.creationStatus, "CREATED");

  assert.equal(payment.environment, "SANDBOX");
  assert.equal(payment.purpose, "ORDER_PAYMENT");
  assert.equal(payment.status, "PENDING");

  assert.equal(order.mode, "PAYABLE");
  assert.equal(order.status, "AWAITING_PAYMENT");
  assert.equal(order.paymentEnvironment, "SANDBOX");

  assert.equal(query.take, 20);

  assert.deepEqual(query.orderBy, [
    { receivedAt: "asc" },
    { id: "asc" },
  ]);
});

test("handles already settled payments", async (t) => {
  setupEnvironment(t);

  const { database } = makeDatabase([
    makeEvent("event-1"),
  ]);

  const result = await processSandboxSettlementBatch(
    database,
    {},
    async () => ({ status: "already_settled" }),
  );

  assert.equal(result.alreadySettled, 1);
  assert.equal(result.settled, 0);
  assert.equal(result.failed, 0);
});

test("reports payments requiring manual review", async (t) => {
  setupEnvironment(t);

  const { database, updates } = makeDatabase([
    makeEvent("event-1"),
  ]);

  const result = await processSandboxSettlementBatch(
    database,
    {},
    async () => ({
      status: "review_required",
      reason: "underpayment",
    }),
  );

  assert.equal(result.reviewRequired, 1);
  assert.deepEqual(result.reviewEventIds, ["event-1"]);
  assert.equal(result.settled, 0);
  assert.deepEqual(updates[0].where, {
    id: "event-1", environment: "SANDBOX", source: "RECONCILIATION", processingStatus: "PENDING",
  });
  assert.equal(updates[0].data.processingStatus, "REVIEW_REQUIRED");
  assert.equal(updates[0].data.reasonCode, "underpayment");
});

test("continues processing after a failed settlement", async (t) => {
  setupEnvironment(t);

  const { database } = makeDatabase([
    makeEvent("event-1"),
    makeEvent("event-2"),
  ]);

  const result = await processSandboxSettlementBatch(
    database,
    {},
    async (_, eventId) => {
      if (eventId === "event-1") {
        throw new Error("Simulated failure");
      }

      return { status: "settled" };
    },
  );

  assert.equal(result.failed, 1);
  assert.equal(result.settled, 1);
  assert.deepEqual(result.failedEventIds, ["event-1"]);
});

test("returns an empty summary when no events exist", async (t) => {
  setupEnvironment(t);

  const { database } = makeDatabase();

  const result = await processSandboxSettlementBatch(
    database,
    {},
    async () => {
      assert.fail("Settlement should not be called");
    },
  );

  assert.equal(result.scanned, 0);
  assert.equal(result.settled, 0);
  assert.equal(result.nextCursor, null);
});

test("supports cursor pagination", async (t) => {
  setupEnvironment(t);

  const event = makeEvent("event-2");
  const cursor = makeEvent("event-1");

  const { database, queries } = makeDatabase([event]);

  const result = await processSandboxSettlementBatch(
    database,
    { limit: 1, cursor },
    async () => ({ status: "settled" }),
  );

  assert.equal(queries[0].take, 1);

  assert.deepEqual(queries[0].where.OR, [
    {
      receivedAt: { gt: cursor.receivedAt },
    },
    {
      receivedAt: cursor.receivedAt,
      id: { gt: cursor.id },
    },
  ]);

  assert.deepEqual(result.nextCursor, event);
});

test("rejects invalid batch limits", async (t) => {
  setupEnvironment(t);

  const { database, queries } = makeDatabase();

  for (const limit of [0, -1, 101, 1.5]) {
    await assert.rejects(
      processSandboxSettlementBatch(database, { limit }),
      { code: "invalid_input" },
    );
  }

  assert.equal(queries.length, 0);
});

test("blocks settlement when payments are disabled", async (t) => {
  setupEnvironment(t, {
    NOWPAYMENTS_ENABLED: "false",
  });

  const { database, queries } = makeDatabase();

  await assert.rejects(
    processSandboxSettlementBatch(database),
    { code: "disabled" },
  );

  assert.equal(queries.length, 0);
});

test("blocks production settlement processing", async (t) => {
  setupEnvironment(t, {
    NOWPAYMENTS_ENVIRONMENT: "production",
  });

  const { database, queries } = makeDatabase();

  await assert.rejects(
    processSandboxSettlementBatch(database),
    { code: "configuration" },
  );

  assert.equal(queries.length, 0);
});
