import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import * as invoiceModule from "../app/lib/payments/invoice-service.server.ts";

const { createPaymentInvoice } =
  invoiceModule.default ?? invoiceModule;

function setup(t, handler) {
  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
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

  const customer = {
    id: randomUUID(),
    role: "CUSTOMER",
  };

  const attempt = {
    id: randomUUID(),
    reference: "UPA-TEST",
    environment: "SANDBOX",
    creationStatus: "PREPARED",
    providerInvoiceId: null,
    invoiceUrl: null,

    requestSnapshot: {
      priceAmountCents: 2240,
      price_currency: "usd",
      order_id: "UPA-TEST",
    },

    payment: {
      customerId: customer.id,
      expectedAmountCents: 2240,
      status: "PENDING",
    },
  };

  const database = {
    paymentAttempt: {
      async findFirst({ where }) {
        if (
          where.id !== attempt.id ||
          where.environment !== attempt.environment ||
          (
            where.payment?.customerId !== undefined &&
            where.payment.customerId !== customer.id
          )
        ) {
          return null;
        }

        return {
          ...attempt,
          payment: { ...attempt.payment },
        };
      },

      async updateMany({ where, data }) {
        if (
          where.id !== attempt.id ||
          where.environment !== attempt.environment ||
          where.creationStatus !== attempt.creationStatus ||
          (
            where.payment?.status !== undefined &&
            where.payment.status !== attempt.payment.status
          )
        ) {
          return { count: 0 };
        }

        Object.assign(attempt, data);

        return { count: 1 };
      },
    },
  };

  let calls = 0;

  t.mock.method(globalThis, "fetch", async (...args) => {
    calls++;
    return handler(...args);
  });

  return {
    customer,
    attempt,
    database,
    calls: () => calls,
  };
}

function invoiceResponse(overrides = {}) {
  return new Response(
    JSON.stringify({
      id: "invoice-123",
      invoice_url:
        "https://nowpayments.io/payment/?iid=123",
      price_amount: "22.40",
      price_currency: "usd",
      pay_currency: null,
      ...overrides,
    }),
    { status: 201 },
  );
}

test("creates an invoice once and reuses it", async (t) => {
  const ctx = setup(t, async (url, options) => {
    assert.equal(
      url,
      "https://api-sandbox.nowpayments.io/v1/invoice",
    );

    const body = JSON.parse(options.body);

    assert.equal(body.price_amount, 22.4);
    assert.equal(body.order_id, "UPA-TEST");

    return invoiceResponse();
  });

  const first = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  const second = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(first.status, "created");
  assert.deepEqual(first, second);
  assert.equal(ctx.calls(), 1);
});

test("concurrent requests create only one invoice", async (t) => {
  const ctx = setup(t, async () => invoiceResponse());

  const results = await Promise.all([
    createPaymentInvoice(
      ctx.database, ctx.customer, ctx.attempt.id,
    ),
    createPaymentInvoice(
      ctx.database, ctx.customer, ctx.attempt.id,
    ),
  ]);

  assert.ok(
    results.some((result) => result.status === "created"),
  );

  assert.equal(ctx.calls(), 1);
});

test("network failure blocks automatic retries", async (t) => {
  const ctx = setup(t, async () => {
    throw new Error("Network failure");
  });

  for (let i = 0; i < 2; i++) {
    const result = await createPaymentInvoice(
      ctx.database,
      ctx.customer,
      ctx.attempt.id,
    );

    assert.equal(result.status, "unknown");
  }

  assert.equal(ctx.attempt.creationStatus, "UNKNOWN");
  assert.equal(ctx.calls(), 1);
});

test("rejects a mismatched invoice amount", async (t) => {
  const ctx = setup(t, async () =>
    invoiceResponse({ price_amount: "1.00" }),
  );

  const result = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(result.status, "unknown");
  assert.equal(ctx.attempt.creationStatus, "UNKNOWN");
});

test("rejects an untrusted invoice URL", async (t) => {
  const ctx = setup(t, async () =>
    invoiceResponse({
      invoice_url: "https://example.com/payment",
    }),
  );

  const result = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(result.status, "unknown");
});

test("prevents requests to the production environment", async (t) => {
  const ctx = setup(t, async () => invoiceResponse());

  process.env.NOWPAYMENTS_ENVIRONMENT = "production";

  const result = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(result.status, "rejected");
  assert.equal(ctx.calls(), 0);
});

test("prevents access to another customer's attempt", async (t) => {
  const ctx = setup(t, async () => invoiceResponse());

  await assert.rejects(
    createPaymentInvoice(
      ctx.database,
      { id: randomUUID(), role: "CUSTOMER" },
      ctx.attempt.id,
    ),
    { code: "forbidden" },
  );

  assert.equal(ctx.calls(), 0);
});

test("does not create invoices for completed payments", async (t) => {
  const ctx = setup(t, async () => invoiceResponse());

  ctx.attempt.payment.status = "SUCCEEDED";

  const result = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(result.status, "not_payable");
  assert.equal(ctx.calls(), 0);
});
