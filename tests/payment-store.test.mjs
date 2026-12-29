import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const loadModule = createRequire(import.meta.url);
const { createPaymentWithAttempt, transitionInvoiceAttempt, recordVerifiedPaymentIpn, findCustomerPayment, listCustomerOrderPayments } =
  loadModule("../app/lib/payments/payment-store.server.ts");
const customer = { id: randomUUID(), role: "CUSTOMER" };
const input = { environment: "SANDBOX", purpose: "WALLET_DEPOSIT", expectedAmountCents: 2240, idempotencyKey: randomUUID() };
const unusedDatabase = { $transaction: () => assert.fail("invalid input must not reach the database") };

test("payment creation rejects invalid cents, identifiers, purposes and environments", async () => {
  for (const amount of [0, -1, 1.5, NaN, Infinity, 2_147_483_648, "2240"]) {
    await assert.rejects(createPaymentWithAttempt(unusedDatabase, customer, { ...input, expectedAmountCents: amount }), { code: "invalid_input" });
  }
  for (const override of [
    { environment: "sandbox" }, { purpose: "UNKNOWN" }, { idempotencyKey: "invalid" },
    { purpose: "ORDER_PAYMENT" }, { orderId: randomUUID() }, { payCurrency: "" }, { isFixedRate: "true" },
  ]) {
    await assert.rejects(createPaymentWithAttempt(unusedDatabase, customer, { ...input, ...override }), { code: "invalid_input" });
  }
  await assert.rejects(createPaymentWithAttempt(unusedDatabase, { ...customer, role: "ADMIN" }, input), { code: "forbidden" });
});

test("an invalid signature cannot create a durable callback event", async () => {
  await assert.rejects(recordVerifiedPaymentIpn(unusedDatabase, "SANDBOX", "{}", new Headers(), "secret"), { code: "invalid_signature" });
});

test("invoice transitions reject invalid transitions and reject mismatched amounts before mutation", async () => {
  await assert.rejects(transitionInvoiceAttempt(unusedDatabase, randomUUID(), "SANDBOX", { from: "UNKNOWN", to: "REQUESTING" }), { code: "invalid_input" });
  const database = { paymentAttempt: {
    findFirst: async () => ({ payment: { expectedAmountCents: 2240 } }),
    updateMany: () => assert.fail("a mismatched invoice must not be persisted"),
  } };
  for (const price_amount of ["22.399999", "22.400001", "2240", "2.24e1", "-22.40"]) {
    await assert.rejects(transitionInvoiceAttempt(database, randomUUID(), "SANDBOX", {
      from: "REQUESTING", to: "CREATED", invoice: {
        id: "invoice", invoice_url: "https://example.test/invoice", price_amount, price_currency: "usd", pay_currency: null,
      },
    }), { code: "invalid_input" });
  }
});

test("customer reads bind both the owner and environment", async () => {
  const id = randomUUID();
  const database = { payment: { findFirst: async ({ where }) => {
    assert.deepEqual(where, { id, customerId: customer.id, environment: "PRODUCTION" });
    return null;
  } } };
  assert.equal(await findCustomerPayment(database, customer, "PRODUCTION", id), null);
  assert.equal(await findCustomerPayment(unusedDatabase, customer, "SANDBOX", "bad-id"), null);
});

test("sandbox history selects owned order payments and their latest invoice only", async (t) => {
  const findMany = t.mock.fn(async () => []);
  const database = { payment: { findMany } };
  await assert.rejects(listCustomerOrderPayments(database, { ...customer, role: "ADMIN" }, "SANDBOX"), { code: "forbidden" });
  assert.equal(findMany.mock.callCount(), 0);

  await listCustomerOrderPayments(database, customer, "SANDBOX");
  const [query] = findMany.mock.calls[0].arguments;
  assert.deepEqual(query.where, {
    customerId: customer.id, customer: { role: "CUSTOMER" }, environment: "SANDBOX", purpose: "ORDER_PAYMENT",
    order: { customerId: customer.id, mode: "PAYABLE", paymentEnvironment: "SANDBOX" },
  });
  assert.deepEqual(query.select.order, { select: { reference: true, status: true } });
  assert.deepEqual(query.select.attempts, {
    orderBy: { attemptNumber: "desc" }, take: 1,
    select: { creationStatus: true, providerInvoiceId: true, invoiceUrl: true,
      providerPayments: {
        where: { events: { some: { source: "RECONCILIATION", payload: { path: ["payment_status"], not: "waiting" } } } },
        select: { id: true }, take: 1,
      },
    },
  });
});

test("sandbox history renders persisted fields and only links to eligible invoices", (t) => {
  const { PaymentTable } = loadModule("../app/components/dashboard/payment-table.tsx");
  const settings = {
    UNIPROXY_CUSTOMER_MODE: "testing", UNIPROXY_SANDBOX_CHECKOUT_ENABLED: "true", NOWPAYMENTS_ENABLED: "true", NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key", NOWPAYMENTS_REQUEST_TIMEOUT_MS: "1000",
    NOWPAYMENTS_SANDBOX_IPN_SECRET: "mock-ipn-secret",
    NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL: "https://sandbox.example.test/api/payments/nowpayments/sandbox/ipn",
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const attempt = {
    creationStatus: "CREATED", providerInvoiceId: "invoice-id", invoiceUrl: "https://nowpayments.io/payment/?iid=invoice-id",
    providerPayments: [],
  };
  const payment = {
    id: randomUUID(), order: { reference: "UP-EXAMPLE", status: "AWAITING_PAYMENT" }, status: "PENDING",
    expectedAmountCents: 2240, currency: "USD", createdAt: new Date("2026-12-05T09:30:00.000Z"), attempts: [attempt],
  };
  const render = (overrides = {}, sandbox = true) => renderToStaticMarkup(createElement(PaymentTable, { payments: [{ ...payment, ...overrides }], sandbox }));
  const active = render();
  assert.match(active, /aria-label="Payment history"/);
  assert.match(active, /<small>Sandbox<\/small>/);
  assert.match(active, /UP-EXAMPLE/);
  assert.match(active, /\$22\.40 USD/);
  assert.match(active, />Pending</);
  assert.match(active, />Created<\/td>/);
  assert.match(active, /<time dateTime="2026-12-05T09:30:00.000Z">/i);
  assert.ok(active.includes(`href="${attempt.invoiceUrl}"`));
  assert.doesNotMatch(render({}, false), /Sandbox|Resume sandbox payment|https:\/\//);

  for (const overrides of [
    { status: "SUCCEEDED" }, { status: "REVIEW_REQUIRED" }, { order: { ...payment.order, status: "PAID" } },
    { attempts: [] }, { attempts: [{ ...attempt, creationStatus: "UNKNOWN" }] },
    { attempts: [{ ...attempt, providerInvoiceId: null }] },
    { attempts: [{ ...attempt, providerPayments: [{ id: "observed-payment" }] }] },
    { attempts: [{ ...attempt, invoiceUrl: "https://nowpayments.io.example.test/invoice" }] },
  ]) {
    assert.doesNotMatch(render(overrides), /Resume sandbox payment|https:\/\//);
  }
  assert.match(render({ attempts: [] }), /No invoice/);
  assert.match(render({ status: "SUCCEEDED", deliverySuspendedAt: new Date() }), /Refund reported/);

  for (const [key, value] of Object.entries({
    UNIPROXY_SANDBOX_CHECKOUT_ENABLED: "false", NOWPAYMENTS_ENABLED: "false", NOWPAYMENTS_ENVIRONMENT: "production",
  })) {
    process.env[key] = value;
    const disabled = render();
    assert.match(disabled, /UP-EXAMPLE/);
    assert.doesNotMatch(disabled, /Resume sandbox payment|https:\/\//);
    process.env[key] = settings[key];
  }
});
