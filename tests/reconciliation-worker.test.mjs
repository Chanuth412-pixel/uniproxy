
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as providerModule from "../app/lib/payments/nowpayments.server.ts";

import * as workerModule
  from "../app/lib/payments/reconciliation-worker.server.ts";

const { processSandboxReconciliationBatch } =
  workerModule.default ?? workerModule;
const { NowPaymentsError } = providerModule.default ?? providerModule;

function setup(t, statuses = []) {
  const settings = {
    UNIPROXY_CUSTOMER_MODE: "testing",
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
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

  // Prevent accidental external requests.
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("External requests are forbidden");
  });

  const events = statuses.map((_, index) => ({
    id: randomUUID(),
    receivedAt: new Date(Date.now() + index),
    retryCount: 0,
  }));

  const processed = [];
  const updates = [];

  let query;

  const database = {
    paymentEvent: {
      async findMany(options) {
        query = options;
        return events.slice(0, options.take);
      },
      async updateMany(options) {
        updates.push(options);
        return { count: 1 };
      },
    },
  };

  async function reconcile(_, eventId) {
    processed.push(eventId);

    const index = events.findIndex(
      (event) => event.id === eventId,
    );

    const status = statuses[index];

    if (status === "failed") {
      throw new Error("Simulated provider failure");
    }
    if (status === "rate_limit" || status === "timeout") throw new NowPaymentsError(status);

    return { status };
  }

  return {
    database,
    events,
    reconcile,
    processed,
    updates,
    query: () => query,
  };
}

test("processes pending sandbox callbacks", async (t) => {
  const ctx = setup(t, [
    "recorded",
    "review_required",
    "already_processed",
  ]);

  const result = await processSandboxReconciliationBatch(
    ctx.database,
    {},
    ctx.reconcile,
  );

  assert.equal(result.scanned, 3);
  assert.equal(result.recorded, 1);
  assert.equal(result.reviewRequired, 1);
  assert.equal(result.alreadyProcessed, 1);
  assert.equal(result.failed, 0);

  assert.equal(ctx.query().where.environment, "SANDBOX");
  assert.equal(ctx.query().where.source, "IPN");
  assert.equal(ctx.query().where.processingStatus, "PENDING");
});

test("continues processing after a failed event", async (t) => {
  const ctx = setup(t, [
    "failed",
    "recorded",
  ]);

  const result = await processSandboxReconciliationBatch(
    ctx.database,
    {},
    ctx.reconcile,
  );

  assert.equal(result.failed, 1);
  assert.equal(result.recorded, 1);
  assert.deepEqual(
    result.failedEventIds,
    [ctx.events[0].id],
  );
});

test("respects the batch limit", async (t) => {
  const ctx = setup(t, [
    "recorded",
    "recorded",
    "recorded",
  ]);

  const result = await processSandboxReconciliationBatch(
    ctx.database,
    { limit: 2 },
    ctx.reconcile,
  );

  assert.equal(result.scanned, 2);
  assert.equal(ctx.processed.length, 2);

  assert.deepEqual(
    result.nextCursor,
    { id: ctx.events[1].id, receivedAt: ctx.events[1].receivedAt },
  );
});

test("persists a rate-limit backoff and stops provider calls for this batch", async (t) => {
  const ctx = setup(t, ["rate_limit", "recorded"]);
  const result = await processSandboxReconciliationBatch(ctx.database, { limit: 2 }, ctx.reconcile);
  assert.equal(result.throttled, true);
  assert.equal(result.retryScheduled, 1);
  assert.equal(result.nextCursor, null);
  assert.equal(ctx.processed.length, 1);
  assert.equal(ctx.updates[0].where.retryCount, 0);
  assert.equal(ctx.updates[0].where.processingStatus, "PENDING");
  assert.equal(ctx.updates[0].data.retryCount, 1);
  assert.ok(ctx.updates[0].data.retryAfter.getTime() - Date.now() >= 119_000);
});

test("sends the sixth transient failure to review", async (t) => {
  const ctx = setup(t, ["timeout"]);
  ctx.events[0].retryCount = 5;
  const result = await processSandboxReconciliationBatch(ctx.database, {}, ctx.reconcile);
  assert.equal(result.reviewRequired, 1);
  assert.equal(ctx.updates[0].data.processingStatus, "REVIEW_REQUIRED");
  assert.equal(ctx.updates[0].data.reasonCode, "provider_lookup_retry_exhausted");
});

test("uses the cursor to continue scanning", async (t) => {
  const ctx = setup(t);

  const cursor = {
    id: randomUUID(),
    receivedAt: new Date(),
  };

  await processSandboxReconciliationBatch(
    ctx.database,
    { cursor },
    ctx.reconcile,
  );

  assert.deepEqual(ctx.query().where.OR, [
    {
      receivedAt: { gt: cursor.receivedAt },
    },
    {
      receivedAt: cursor.receivedAt,
      id: { gt: cursor.id },
    },
  ]);
});

test("handles an empty queue", async (t) => {
  const ctx = setup(t);

  const result = await processSandboxReconciliationBatch(
    ctx.database,
    {},
    ctx.reconcile,
  );

  assert.equal(result.scanned, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.nextCursor, null);
});

test("rejects an invalid batch limit", async (t) => {
  const ctx = setup(t);

  await assert.rejects(
    processSandboxReconciliationBatch(
      ctx.database,
      { limit: 101 },
      ctx.reconcile,
    ),
    { code: "invalid_input" },
  );
});

test("blocks production reconciliation", async (t) => {
  const ctx = setup(t);

  process.env.NOWPAYMENTS_ENVIRONMENT = "production";

  await assert.rejects(
    processSandboxReconciliationBatch(
      ctx.database,
      {},
      ctx.reconcile,
    ),
    { code: "configuration" },
  );

  assert.equal(ctx.processed.length, 0);
  assert.equal(ctx.query(), undefined);
});

test("blocks processing when payments are disabled", async (t) => {
  const ctx = setup(t);

  process.env.NOWPAYMENTS_ENABLED = "false";

  await assert.rejects(
    processSandboxReconciliationBatch(
      ctx.database,
      {},
      ctx.reconcile,
    ),
    { code: "disabled" },
  );

  assert.equal(ctx.processed.length, 0);
});
