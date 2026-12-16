import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";

const loadModule = createRequire(import.meta.url);
const { PrismaClient } = loadModule("../app/generated/prisma/client.ts");
const { createPaymentWithAttempt, preparePaymentAttempt, transitionInvoiceAttempt, findCustomerPayment,
  listCustomerPayments, recordProviderPayment, recordVerifiedPaymentIpn } = loadModule("../app/lib/payments/payment-store.server.ts");
const { canonicalizePaymentPayload } = loadModule("../app/lib/payments/ipn-signature.server.ts");

function submission(overrides = {}) {
  return { environment: "SANDBOX", purpose: "WALLET_DEPOSIT", expectedAmountCents: 2240, idempotencyKey: randomUUID(), ...overrides };
}

async function withCustomers(run) {
  const connectionString = process.env.PAYMENT_TEST_DATABASE_URL;
  assert.ok(connectionString, "Set PAYMENT_TEST_DATABASE_URL to a disposable, migrated PostgreSQL database.");
  const database = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const customer = { id: randomUUID(), role: "CUSTOMER" };
  const other = { id: randomUUID(), role: "CUSTOMER" };
  const admin = { id: randomUUID(), role: "ADMIN" };
  const prefix = randomUUID();
  const ids = [customer.id, other.id, admin.id];
  const paymentFilter = { customerId: { in: ids } };
  try {
    await database.user.createMany({ data: [customer, other, admin].map(({ id, role }) => ({
      id, role, email: `${id}@payments.test`, passwordHash: "disabled-test-account",
    })) });
    await run(database, customer, other, admin, prefix);
  } finally {
    try {
      await database.paymentEvent.deleteMany({ where: { providerPaymentId: { startsWith: prefix } } });
      await database.providerPayment.deleteMany({ where: { attempt: { payment: paymentFilter } } });
      await database.paymentAttempt.deleteMany({ where: { payment: paymentFilter } });
      await database.payment.deleteMany({ where: paymentFilter });
      await database.order.deleteMany({ where: { customerId: { in: ids } } });
      await database.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await database.$disconnect(); }
  }
}

async function makeOrder(database, customer, overrides = {}) {
  return database.order.create({ data: {
    customerId: customer.id, reference: `UP-${randomUUID()}`, productType: "IPV6", packageId: "100", packageName: "100 GB",
    configuration: {}, durationDays: 30, bandwidthGb: 100, countryAllocation: {}, addOns: [],
    catalogBasePriceCents: 2000, markupPercent: "12", sellingPriceCents: 2240,
    idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64), ...overrides,
  } });
}

function rawPayment(customer, overrides = {}) {
  return { reference: `UPP-${randomUUID()}`, customerId: customer.id, purpose: "WALLET_DEPOSIT", environment: "SANDBOX",
    expectedAmountCents: 2240, idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64), ...overrides };
}

function invoice(id) {
  return { id, invoice_url: `https://example.test/${id}`, price_amount: "22.4000", price_currency: "usd", pay_currency: null };
}

async function createdAttempt(database, customer, input = submission()) {
  const payment = await createPaymentWithAttempt(database, customer, input);
  const [attempt] = payment.attempts;
  assert.equal(await transitionInvoiceAttempt(database, attempt.id, input.environment, { from: "PREPARED", to: "REQUESTING" }), true);
  const response = invoice(randomUUID());
  assert.equal(await transitionInvoiceAttempt(database, attempt.id, input.environment, { from: "REQUESTING", to: "CREATED", invoice: response }), true);
  return { payment, attempt, response };
}

test("concurrent payment submissions create one obligation and attempt and reject conflicting retries", async () => {
  await withCustomers(async (database, customer, other, admin) => {
    const input = submission();
    const [first, retry] = await Promise.all([
      createPaymentWithAttempt(database, customer, input), createPaymentWithAttempt(database, customer, input),
    ]);
    assert.equal(first.id, retry.id);
    assert.equal(first.attempts.length, 1);
    assert.equal(first.attempts[0].id, retry.attempts[0].id);
    assert.equal(first.currency, "USD");
    await assert.rejects(createPaymentWithAttempt(database, customer, { ...input, expectedAmountCents: 2241 }), { code: "conflict" });
    assert.equal(await database.payment.count({ where: { customerId: customer.id } }), 1);
    assert.equal(await database.paymentAttempt.count({ where: { paymentId: first.id } }), 1);
    const ownedByOther = await createPaymentWithAttempt(database, other, input);
    assert.notEqual(ownedByOther.id, first.id);
    assert.equal(await findCustomerPayment(database, other, "SANDBOX", first.id), null);
    assert.equal(await findCustomerPayment(database, customer, "PRODUCTION", first.id), null);
    assert.deepEqual((await listCustomerPayments(database, customer, "SANDBOX")).map(({ id }) => id), [first.id]);
    await assert.rejects(createPaymentWithAttempt(database, { ...admin, role: "CUSTOMER" }, submission()), { code: "forbidden" });
  });
});

test("database guards preserve test classification and validate payable ownership, amount and environment", async () => {
  await withCustomers(async (database, customer, other, admin) => {
    const legacy = await makeOrder(database, customer);
    assert.equal(legacy.mode, "TEST");
    assert.equal(legacy.paymentEnvironment, null);
    await assert.rejects(database.order.update({ where: { id: legacy.id }, data: { mode: "PAYABLE", status: "AWAITING_PAYMENT", paymentEnvironment: "SANDBOX" } }));
    await assert.rejects(createPaymentWithAttempt(database, customer, submission({ purpose: "ORDER_PAYMENT", orderId: legacy.id })));
    await assert.rejects(database.payment.create({ data: rawPayment(customer, { purpose: "ORDER_PAYMENT", orderId: legacy.id }) }));
    const payable = await makeOrder(database, customer, { mode: "PAYABLE", status: "AWAITING_PAYMENT", paymentEnvironment: "SANDBOX" });
    for (const override of [{ customerId: other.id }, { expectedAmountCents: 2241 }, { environment: "PRODUCTION" }]) {
      await assert.rejects(database.payment.create({ data: rawPayment(customer, { purpose: "ORDER_PAYMENT", orderId: payable.id, ...override }) }));
    }
    const payment = await createPaymentWithAttempt(database, customer, submission({ purpose: "ORDER_PAYMENT", orderId: payable.id }));
    assert.equal(payment.orderId, payable.id);
    await assert.rejects(database.order.update({ where: { id: payable.id }, data: { packageId: "changed-plan" } }), /Payable order snapshot is immutable/);
    await assert.rejects(database.order.update({ where: { id: payable.id }, data: { sellingPriceCents: 3000 } }));
    await assert.rejects(database.payment.update({ where: { id: payment.id }, data: { customerId: other.id } }));
    await assert.rejects(database.payment.update({ where: { id: payment.id }, data: { orderId: legacy.id } }));
    await assert.rejects(database.payment.create({ data: rawPayment(admin) }));
    for (const expectedAmountCents of [0, -1, 2_147_483_648]) {
      await assert.rejects(database.payment.create({ data: rawPayment(customer, { expectedAmountCents }) }));
    }
    await assert.rejects(database.payment.create({ data: rawPayment(customer, { currency: "EUR" }) }));
    await assert.rejects(database.payment.create({ data: rawPayment(customer, { purpose: "ORDER_PAYMENT" }) }));
    await assert.rejects(database.user.delete({ where: { id: customer.id } }));
  });
});

test("an attempt insertion failure rolls back the payment obligation", async () => {
  await withCustomers(async (database, customer) => {
    const input = submission();
    const failingDatabase = { $transaction: (run) => database.$transaction((transaction) => run({
      user: transaction.user, payment: transaction.payment,
      paymentAttempt: { create: async () => { throw new Error("simulated attempt insertion failure"); } },
    })) };
    await assert.rejects(createPaymentWithAttempt(failingDatabase, customer, input), /simulated attempt insertion failure/);
    assert.equal(await database.payment.count({ where: { customerId: customer.id } }), 0);
    const retry = await createPaymentWithAttempt(database, customer, input);
    assert.equal(retry.attempts.length, 1);
  });
});

test("invoice claims are atomic, uncertain outcomes block retries, and confirmed rejection permits a new attempt", async () => {
  await withCustomers(async (database, customer, other) => {
    const payment = await createPaymentWithAttempt(database, customer, submission());
    const [attempt] = payment.attempts;
    const claims = await Promise.all([1, 2].map(() => transitionInvoiceAttempt(database, attempt.id, "SANDBOX", { from: "PREPARED", to: "REQUESTING" })));
    assert.deepEqual(claims.sort(), [false, true]);
    assert.equal(await transitionInvoiceAttempt(database, attempt.id, "PRODUCTION", { from: "REQUESTING", to: "UNKNOWN", errorCode: "timeout" }), false);
    assert.equal(await transitionInvoiceAttempt(database, attempt.id, "SANDBOX", { from: "REQUESTING", to: "UNKNOWN", errorCode: "timeout" }), true);
    await assert.rejects(preparePaymentAttempt(database, customer, payment.id, "SANDBOX", randomUUID()), { code: "unresolved_attempt" });
    await assert.rejects(preparePaymentAttempt(database, other, payment.id, "SANDBOX", randomUUID()), { code: "forbidden" });
    await assert.rejects(database.paymentAttempt.update({ where: { id: attempt.id }, data: { creationStatus: "PREPARED", requestStartedAt: null } }));
    assert.equal(await transitionInvoiceAttempt(database, attempt.id, "SANDBOX", { from: "UNKNOWN", to: "REJECTED", errorCode: "confirmed_absent" }), true);
    const key = randomUUID();
    const [next, retry] = await Promise.all([1, 2].map(() => preparePaymentAttempt(database, customer, payment.id, "SANDBOX", key)));
    assert.equal(next.id, retry.id);
    assert.equal(next.attemptNumber, 2);
    assert.notEqual(next.reference, attempt.reference);
    await assert.rejects(preparePaymentAttempt(database, customer, payment.id, "SANDBOX", key, { payCurrency: "btc" }), { code: "conflict" });
  });
});

test("composite foreign keys and provider identifier uniqueness isolate environments", async () => {
  await withCustomers(async (database, customer, other, admin, prefix) => {
    const sandbox = await createdAttempt(database, customer);
    const production = await createdAttempt(database, customer, submission({ environment: "PRODUCTION" }));
    const unattempted = await database.payment.create({ data: rawPayment(customer) });
    await assert.rejects(database.paymentAttempt.create({ data: {
      reference: `UPA-${randomUUID()}`, paymentId: unattempted.id, environment: "PRODUCTION", attemptNumber: 1,
      idempotencyKey: randomUUID(), requestFingerprint: "b".repeat(64), requestSnapshot: {},
    } }));
    const observation = { payment_id: prefix, payment_status: "waiting", invoice_id: sandbox.response.id, order_id: sandbox.attempt.reference, price_amount: "22.40", price_currency: "usd" };
    const first = await recordProviderPayment(database, sandbox.attempt.id, "SANDBOX", observation);
    const same = await recordProviderPayment(database, sandbox.attempt.id, "SANDBOX", { ...observation, payment_status: "finished" });
    assert.equal(first.id, same.id);
    assert.equal(same.providerStatus, "waiting");
    const another = await createdAttempt(database, customer);
    await assert.rejects(recordProviderPayment(database, another.attempt.id, "SANDBOX", {
      ...observation, invoice_id: another.response.id, order_id: another.attempt.reference,
    }), { code: "conflict" });
    const separate = await recordProviderPayment(database, production.attempt.id, "PRODUCTION", {
      ...observation, invoice_id: production.response.id, order_id: production.attempt.reference,
    });
    assert.notEqual(first.id, separate.id);
    await recordProviderPayment(database, sandbox.attempt.id, "SANDBOX", { ...observation, payment_id: `${prefix}-extra` });
    assert.equal(await database.providerPayment.count({ where: { attemptId: sandbox.attempt.id } }), 2);
    await assert.rejects(database.providerPayment.create({ data: {
      attemptId: sandbox.attempt.id, environment: "PRODUCTION", providerPaymentId: `${prefix}-bad`, providerStatus: "waiting", amountSnapshot: {},
    } }));
    await assert.rejects(database.providerPayment.update({ where: { id: first.id }, data: { attemptId: production.attempt.id } }));
    await assert.rejects(database.paymentEvent.create({ data: {
      environment: "PRODUCTION", providerPaymentRecordId: first.id, providerPaymentId: prefix,
      source: "IPN", payloadHash: "a".repeat(64), payload: {},
    } }));
  });
});

test("completion timestamps and invoice identities survive retries and later updates", async () => {
  await withCustomers(async (database, customer, other, admin, prefix) => {
    const { payment, attempt, response } = await createdAttempt(database, customer);
    assert.equal(await transitionInvoiceAttempt(database, attempt.id, "SANDBOX", { from: "REQUESTING", to: "CREATED", invoice: response }), false);
    await assert.rejects(database.paymentAttempt.update({ where: { id: attempt.id }, data: { providerInvoiceId: "replacement" } }));
    const completedAt = new Date("2026-12-02T00:00:00.000Z");
    await database.payment.update({ where: { id: payment.id }, data: { status: "SUCCEEDED", completedAt } });
    await assert.rejects(database.payment.update({ where: { id: payment.id }, data: { completedAt: null } }));
    const provider = await recordProviderPayment(database, attempt.id, "SANDBOX", {
      payment_id: prefix, payment_status: "finished", order_id: attempt.reference, invoice_id: response.id,
    });
    await database.providerPayment.update({ where: { id: provider.id }, data: { completedAt } });
    await assert.rejects(database.providerPayment.update({ where: { id: provider.id }, data: { completedAt: new Date() } }));
    assert.equal((await findCustomerPayment(database, customer, "SANDBOX", payment.id)).completedAt.toISOString(), completedAt.toISOString());
  });
});

test("verified callbacks deduplicate reordered JSON and preserve out-of-order observations without settlement", async () => {
  await withCustomers(async (database, customer, other, admin, prefix) => {
    const { payment, attempt, response } = await createdAttempt(database, customer);
    const secret = "test-secret";
    const payload = { payment_id: prefix, invoice_id: response.id, order_id: attempt.reference, payment_status: "finished", price_amount: "22.40", fee: { b: 2, a: 1 } };
    function signed(value) {
      return new Headers({ "x-nowpayments-sig": createHmac("sha512", secret).update(canonicalizePaymentPayload(value)).digest("hex") });
    }
    const reordered = { ...Object.fromEntries(Object.entries(payload).reverse()), fee: { a: 1, b: 2 } };
    const [first, duplicate] = await Promise.all([payload, reordered].map((value) => recordVerifiedPaymentIpn(database, "SANDBOX", JSON.stringify(value), signed(value), secret)));
    assert.equal(first.id, duplicate.id);
    const waiting = { ...payload, payment_status: "waiting" };
    const older = await recordVerifiedPaymentIpn(database, "SANDBOX", JSON.stringify(waiting), signed(waiting), secret);
    assert.notEqual(older.id, first.id);
    assert.equal(first.providerPaymentRecordId, null);
    assert.equal(first.processingStatus, "PENDING");
    assert.equal((await findCustomerPayment(database, customer, "SANDBOX", payment.id)).status, "PENDING");
    assert.equal(await database.paymentEvent.count({ where: { providerPaymentId: prefix } }), 2);
    const separate = await recordVerifiedPaymentIpn(database, "PRODUCTION", JSON.stringify(payload), signed(payload), secret);
    assert.notEqual(separate.id, first.id);
    await assert.rejects(database.paymentEvent.update({ where: { id: first.id }, data: { payload: {} } }));
    await assert.rejects(recordVerifiedPaymentIpn(database, "SANDBOX", JSON.stringify(waiting), signed(payload), secret), { code: "invalid_signature" });
  });
});
