import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
delete process.env.PROXY_MARKUP_PERCENT;
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");
const { createSandboxCheckout } = loadModule("../app/lib/orders/sandbox-checkout.server.ts");

const catalog = mapCatProxiesCatalog([{
  id: "supplier-ipv6-traffic-package", title: "Supplier IPv6 Bandwidth", proxyType: "Ipv6p",
  bandwidth: 100, ips: null, speed: null, days: 30, price: 20, hidden: false,
}], "listed-price-provisional");
const invoiceUrl = "https://nowpayments.io/payment/?iid=mock-invoice";
const flag = "UNIPROXY_SANDBOX_CHECKOUT_ENABLED";

function setup(t) {
  for (const [key, value] of Object.entries({
    [flag]: "true", NOWPAYMENTS_ENABLED: "true", NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key", NOWPAYMENTS_REQUEST_TIMEOUT_MS: "1000",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const customer = { id: randomUUID(), role: "CUSTOMER" };
  const state = { customer, source: "catproxies", freshness: "fresh", catalog };
  const orderId = randomUUID();
  const payment = { id: randomUUID(), customerId: customer.id, expectedAmountCents: 2240, status: "PENDING" };
  const attempt = {
    id: randomUUID(), environment: "SANDBOX", creationStatus: "PREPARED", reference: "UPA-MOCK",
    requestSnapshot: { priceAmountCents: 2240, price_currency: "usd", order_id: "UPA-MOCK" },
  };
  const form = new FormData();
  form.set("idempotencyKey", randomUUID());
  form.set("selection", "product=ipv6&plan=traffic&offer=100&quoted=2240");
  form.set("customerId", randomUUID());
  form.set("expectedAmountCents", "1");
  form.set("environment", "PRODUCTION");

  const database = { paymentAttempt: {
    async findFirst({ where }) {
      assert.equal(where.environment, "SANDBOX");
      if (where.payment) assert.equal(where.payment.customerId, customer.id);
      return where.id === attempt.id ? { ...attempt, payment: { ...payment } } : null;
    },
    async updateMany({ where, data }) {
      if (where.id !== attempt.id || where.creationStatus !== attempt.creationStatus
        || (where.payment && where.payment.status !== payment.status)) return { count: 0 };
      if (state.failInvoiceWrite && data.creationStatus !== "REQUESTING") throw new Error("write failed");
      Object.assign(attempt, data);
      return { count: 1 };
    },
  } };
  const dependencies = {
    readRequestUser: t.mock.fn(async () => state.customer),
    getCheckoutCatalog: t.mock.fn(async () => ({ ...state })),
    getDatabase: t.mock.fn(() => database),
    savePayableOrder: t.mock.fn(async (_db, owner, request, order) => {
      assert.equal(owner, customer.id);
      assert.equal(request.idempotencyKey, form.get("idempotencyKey"));
      assert.equal(order.sellingPriceCents, 2240);
      assert.equal(order.mode, "PAYABLE");
      return state.orderConflict ? { error: "Conflicting checkout" } : { id: orderId };
    }),
    createPaymentWithAttempt: t.mock.fn(async (_db, owner, input) => {
      assert.equal(owner.id, customer.id);
      assert.deepEqual(input, {
        purpose: "ORDER_PAYMENT", environment: "SANDBOX", orderId,
        expectedAmountCents: 2240, idempotencyKey: orderId,
      });
      if (state.failPayment) throw new Error("payment store unavailable");
      return { ...payment, attempts: [{ ...attempt }] };
    }),
  };
  const fetch = t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url, "https://api-sandbox.nowpayments.io/v1/invoice");
    assert.equal(request.method, "POST");
    assert.deepEqual(JSON.parse(request.body), { price_amount: 22.4, price_currency: "usd", order_id: "UPA-MOCK" });
    if (state.failProvider) throw new Error("network failure");
    return Response.json({
      id: "mock-invoice", invoice_url: invoiceUrl, price_amount: "22.40", price_currency: "usd", pay_currency: null,
    }, { status: 201 });
  });

  return { state, customer, dependencies, fetch, form, orderId, payment, attempt,
    submit: () => createSandboxCheckout(form, dependencies) };
}

test("requires an explicit flag, a customer session and sandbox payment configuration", async (t) => {
  const { state, customer, dependencies, submit, fetch } = setup(t);
  delete process.env[flag];
  assert.equal((await submit()).status, "disabled");
  assert.equal(dependencies.readRequestUser.mock.callCount(), 0);
  process.env[flag] = "true";
  state.customer = null;
  assert.equal((await submit()).status, "forbidden");
  state.customer = { ...customer, role: "ADMIN" };
  assert.equal((await submit()).status, "forbidden");
  state.customer = customer;
  process.env.NOWPAYMENTS_ENVIRONMENT = "production";
  assert.equal((await submit()).status, "unavailable");
  assert.equal(dependencies.getCheckoutCatalog.mock.callCount(), 0);
  assert.equal(dependencies.getDatabase.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("requires a fresh supplier catalog and a confirmed IPv6 quote before writing", async (t) => {
  const { state, form, dependencies, submit, fetch } = setup(t);
  state.source = "temporary";
  assert.equal((await submit()).status, "catalog_unavailable");
  state.source = "catproxies";
  state.freshness = "stale";
  assert.equal((await submit()).status, "catalog_unavailable");
  state.freshness = "fresh";
  for (const selection of [
    "product=ipv6&plan=traffic&offer=100",
    "product=ipv6&plan=traffic&offer=100&quoted=2239",
    "product=datacenter&plan=datacenter&offer=30.1000.1000&quoted=2240",
  ]) {
    form.set("selection", selection);
    assert.equal((await submit()).status, "invalid_checkout");
  }
  assert.equal(dependencies.getDatabase.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("concurrent submissions reuse the order, payment key and invoice attempt", async (t) => {
  const { submit, fetch, orderId, payment, dependencies } = setup(t);
  const results = await Promise.all([submit(), submit()]);
  for (const result of results) {
    assert.equal(result.orderId, orderId);
    assert.equal(result.paymentId, payment.id);
    assert.ok(["created", "in_progress"].includes(result.status));
  }
  assert.deepEqual(await submit(), { status: "created", orderId, paymentId: payment.id, invoiceId: "mock-invoice", invoiceUrl });
  assert.equal(dependencies.createPaymentWithAttempt.mock.callCount(), 3);
  assert.equal(fetch.mock.callCount(), 1);
});

test("order conflicts stop checkout and payment failures can resume with the same key", async (t) => {
  const { state, submit, fetch, dependencies, orderId } = setup(t);
  state.orderConflict = true;
  assert.equal((await submit()).status, "conflict");
  assert.equal(dependencies.createPaymentWithAttempt.mock.callCount(), 0);
  state.orderConflict = false;
  state.failPayment = true;
  const failed = await submit();
  assert.equal(failed.status, "unavailable");
  assert.equal(failed.orderId, orderId);
  assert.equal(fetch.mock.callCount(), 0);
  state.failPayment = false;
  assert.equal((await submit()).status, "created");
  assert.equal(fetch.mock.callCount(), 1);
});

test("an uncertain invoice stays blocked after a provider failure", async (t) => {
  const { state, attempt, submit, fetch } = setup(t);
  state.failProvider = true;
  assert.equal((await submit()).status, "unknown");
  assert.equal(attempt.creationStatus, "UNKNOWN");
  state.failProvider = false;
  assert.equal((await submit()).status, "unknown");
  assert.equal(fetch.mock.callCount(), 1);
});

test("a provider response followed by a database failure leaves the invoice claimed", async (t) => {
  const { state, attempt, submit, fetch } = setup(t);
  state.failInvoiceWrite = true;
  assert.equal((await submit()).status, "unknown");
  state.failInvoiceWrite = false;
  assert.equal((await submit()).status, "in_progress");
  assert.equal(attempt.creationStatus, "REQUESTING");
  assert.equal(fetch.mock.callCount(), 1);
});

test("rejected invoices and completed payments do not trigger a replacement invoice", async (t) => {
  const { attempt, payment, submit, fetch } = setup(t);
  attempt.creationStatus = "REJECTED";
  assert.equal((await submit()).status, "rejected");
  payment.status = "SUCCEEDED";
  assert.equal((await submit()).status, "not_payable");
  assert.equal(fetch.mock.callCount(), 0);
});
