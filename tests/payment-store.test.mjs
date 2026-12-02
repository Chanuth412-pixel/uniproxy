import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const { createPaymentWithAttempt, transitionInvoiceAttempt, recordVerifiedPaymentIpn, findCustomerPayment } =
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
