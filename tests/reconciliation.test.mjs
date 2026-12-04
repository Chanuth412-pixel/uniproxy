
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import * as reconciliationModule
  from "../app/lib/payments/reconciliation.server.ts";

const { inspectSandboxPayment } =
  reconciliationModule.default ?? reconciliationModule;

function setup(t, overrides = {}) {
  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "10000",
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

  const event = {
    id: randomUUID(),
    environment: "SANDBOX",
    source: "IPN",
    providerPaymentId: "12345",
    providerInvoiceId: "67890",
    attemptReference: "UPA-TEST",
  };

  const attempt = {
    id: randomUUID(),
    paymentId: randomUUID(),
    environment: "SANDBOX",
    reference: "UPA-TEST",
    providerInvoiceId: "67890",
    creationStatus: "CREATED",
    payment: {
      expectedAmountCents: 2240,
      currency: "USD",
    },
  };

  const database = {
    paymentEvent: {
      async findFirst({ where }) {
        return Object.entries(where).every(
          ([key, value]) => event[key] === value,
        ) ? event : null;
      },
    },

    paymentAttempt: {
      async findFirst({ where }) {
        return Object.entries(where).every(
          ([key, value]) => attempt[key] === value,
        ) ? attempt : null;
      },
    },
  };

  let calls = 0;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls++;

    assert.equal(
      url,
      "https://api-sandbox.nowpayments.io/v1/payment/12345",
    );

    assert.equal(options.method, "GET");

    return new Response(
      JSON.stringify({
        payment_id: 12345,
        payment_status: "finished",
        invoice_id: 67890,
        order_id: "UPA-TEST",
        price_amount: "22.40",
        price_currency: "usd",
        ...overrides,
      }),
      { status: 200 },
    );
  });

  return {
    database,
    event,
    attempt,
    calls: () => calls,
  };
}

test("matches a payment with its local invoice", async (t) => {
  const ctx = setup(t);

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.status, "matched");
  assert.equal(result.paymentId, ctx.attempt.paymentId);
  assert.equal(result.providerStatus, "finished");
  assert.equal(ctx.calls(), 1);
});

test("rejects a mismatched amount", async (t) => {
  const ctx = setup(t, { price_amount: "10.00" });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.status, "review_required");
  assert.equal(result.reason, "amount_mismatch");
});

test("rejects a mismatched currency", async (t) => {
  const ctx = setup(t, { price_currency: "eur" });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.reason, "currency_mismatch");
});

test("rejects a mismatched payment identifier", async (t) => {
  const ctx = setup(t, { payment_id: 99999 });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.reason, "payment_id_mismatch");
});

test("rejects a mismatched invoice identifier", async (t) => {
  const ctx = setup(t, { invoice_id: 99999 });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.reason, "invoice_id_mismatch");
});

test("rejects a mismatched attempt reference", async (t) => {
  const ctx = setup(t, { order_id: "UPA-OTHER" });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(
    result.reason,
    "attempt_reference_mismatch",
  );
});

test("does not treat a waiting payment as completed", async (t) => {
  const ctx = setup(t, { payment_status: "waiting" });

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.status, "matched");
  assert.equal(result.providerStatus, "waiting");
});

test("blocks production API requests", async (t) => {
  const ctx = setup(t);

  process.env.NOWPAYMENTS_ENVIRONMENT = "production";

  await assert.rejects(
    inspectSandboxPayment(
      ctx.database,
      ctx.event.id,
    ),
    { code: "configuration" },
  );

  assert.equal(ctx.calls(), 0);
});

test("rejects an unknown local invoice", async (t) => {
  const ctx = setup(t);

  ctx.attempt.providerInvoiceId = "different-invoice";

  const result = await inspectSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.reason, "invoice_not_found");
});
