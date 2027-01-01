import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import * as invoiceModule from "../app/lib/payments/invoice-service.server.ts";
import * as nowPaymentsModule from "../app/lib/payments/nowpayments.server.ts";

const { createPaymentInvoice } =
  invoiceModule.default ?? invoiceModule;
const { isNowPaymentsSandboxConfigured } =
  nowPaymentsModule.default ?? nowPaymentsModule;
const callbackUrl = "https://sandbox.example.test/api/payments/nowpayments/sandbox/ipn";
const callbackSetting = "NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL";

function setup(t, handler) {
  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
    UNIPROXY_CUSTOMER_MODE: "testing",
    NOWPAYMENTS_SANDBOX_IPN_SECRET: "mock-ipn-secret",
    NOWPAYMENTS_PRODUCTION_IPN_SECRET: "mock-production-ipn-secret",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "1000",
    [callbackSetting]: callbackUrl,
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
    providerPayments: [],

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
    assert.equal(body.ipn_callback_url, callbackUrl);
    assert.equal(body.success_url, "https://sandbox.example.test/dashboard/payments");
    assert.equal(body.cancel_url, body.success_url);

    return invoiceResponse();
  });

  const first = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  delete process.env[callbackSetting];
  const second = await createPaymentInvoice(
    ctx.database,
    ctx.customer,
    ctx.attempt.id,
  );

  assert.equal(first.status, "created");
  assert.deepEqual(first, second);
  assert.equal(ctx.calls(), 1);

  ctx.attempt.providerPayments = [{ id: "reconciled-payment" }];
  assert.deepEqual(await createPaymentInvoice(ctx.database, ctx.customer, ctx.attempt.id), { status: "not_payable" });
  assert.equal(ctx.calls(), 1);
});

test("rejects invalid sandbox callback configuration before sending an invoice", async (t) => {
  const ctx = setup(t, async () => assert.fail("Invoice must not be sent"));
  const path = new URL(callbackUrl).pathname;
  assert.equal(isNowPaymentsSandboxConfigured(), true);

  for (const invalid of [
    undefined, "", "not a URL", path,
    `http://sandbox.example.test${path}`,
    `https://user:pass@sandbox.example.test${path}`,
    `https://sandbox.example.test${path.replace("/sandbox/", "/production/")}`,
    `https://localhost${path}`, `https://127.0.0.1${path}`, `https://[::1]${path}`,
    `${callbackUrl}?token=example`, `${callbackUrl}#fragment`,
  ]) {
    if (invalid === undefined) delete process.env[callbackSetting];
    else process.env[callbackSetting] = invalid;
    assert.equal(isNowPaymentsSandboxConfigured(), false, invalid);
  }

  assert.deepEqual(await createPaymentInvoice(ctx.database, ctx.customer, ctx.attempt.id), { status: "rejected" });
  assert.equal(ctx.attempt.creationStatus, "REJECTED");
  assert.equal(ctx.calls(), 0);
});

test("requires a sandbox signing secret for new invoices", async (t) => {
  const ctx = setup(t, async () => assert.fail("Invoice must not be sent"));
  process.env.NOWPAYMENTS_SANDBOX_IPN_SECRET = " ";
  assert.equal(isNowPaymentsSandboxConfigured(), false);
  assert.deepEqual(await createPaymentInvoice(ctx.database, ctx.customer, ctx.attempt.id), { status: "rejected" });
  assert.equal(ctx.calls(), 0);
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

test("creates an invoice when the provider omits pay_currency", async (t) => {
  const ctx = setup(t, async (_url, options) => {
    assert.equal("pay_currency" in JSON.parse(options.body), false);
    return invoiceResponse({ pay_currency: undefined });
  });

  for (let i = 0; i < 2; i++) {
    assert.equal(
      (await createPaymentInvoice(ctx.database, ctx.customer, ctx.attempt.id)).status,
      "created",
    );
  }

  assert.equal(ctx.attempt.creationStatus, "CREATED");
  assert.equal(ctx.attempt.providerInvoiceId, "invoice-123");
  assert.equal(ctx.attempt.lastErrorCode, null);
  assert.equal(ctx.calls(), 1);
});

test("rejected responses record a specific code and are never resent", async (t) => {
  let response;
  const ctx = setup(t, async () => response());

  for (const [overrides, reason, payCurrency] of [
    [{ price_amount: "1.00" }, "price_amount_mismatch"],
    [{ price_amount: "22.41" }, "price_amount_mismatch"],
    [{ price_amount: "22.400000000000000001" }, "price_amount_mismatch"],
    [{ price_currency: "eur" }, "price_currency_mismatch"],
    [{ invoice_url: "https://example.com/payment" }, "invoice_url_untrusted"],
    [{ id: undefined }, "id_missing"],
    [{ pay_currency: undefined }, "pay_currency_mismatch", "btc"],
    [{ pay_currency: "eth" }, "pay_currency_mismatch", "btc"],
  ]) {
    Object.assign(ctx.attempt, { creationStatus: "PREPARED", lastErrorCode: null });
    ctx.attempt.requestSnapshot.pay_currency = payCurrency;
    response = () => invoiceResponse(overrides);
    const before = ctx.calls();

    for (let i = 0; i < 2; i++) {
      assert.deepEqual(
        await createPaymentInvoice(ctx.database, ctx.customer, ctx.attempt.id),
        { status: "unknown" },
      );
    }

    assert.equal(ctx.attempt.creationStatus, "UNKNOWN");
    assert.equal(ctx.attempt.lastErrorCode, `invalid_response_${reason}`);
    assert.equal(ctx.attempt.providerInvoiceId, null);
    assert.equal(ctx.calls(), before + 1);
  }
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
