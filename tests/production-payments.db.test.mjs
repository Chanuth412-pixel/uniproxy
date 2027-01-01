import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const load = createRequire(import.meta.url);
const { getDatabase } = load("../app/lib/db.server.ts");
const { createHostedCheckout } = load("../app/lib/orders/sandbox-checkout.server.ts");
const { validatePayableOrderRequest } = load("../app/lib/orders/payable-order-request.server.ts");
const { savePayableOrder, findOrderSubmission } = load("../app/lib/orders/order-store.ts");
const { createPaymentWithAttempt, markInterruptedInvoices } = load("../app/lib/payments/payment-store.server.ts");
const { mapCatProxiesCatalog } = load("../app/lib/supplier/catalog-mapping.server.ts");
const { enqueueProductionPaymentRecovery } = load("../app/lib/payments/reconciliation-store.server.ts");
const { processReconciliationBatch } = load("../app/lib/payments/reconciliation-worker.server.ts");
const { processSettlementBatch } = load("../app/lib/payments/settlement-worker.server.ts");
const { POST } = load("../app/api/payments/nowpayments/production/ipn/route.ts");

const environment = "PRODUCTION";
const callback = "https://merchant.example.test/api/payments/nowpayments/production/ipn";
const syntheticApiKey = "production-api-fixture";
const syntheticSecret = "production-ipn-fixture";
const sandboxSecret = "sandbox-ipn-fixture";

test("production checkout, callbacks, duplicate protection, settlement and recovery use only mocked provider traffic", async (t) => {
  const testUrl = new URL(process.env.PRODUCTION_PAYMENT_TEST_DATABASE_URL);
  assert.equal(testUrl.hostname, "127.0.0.1");
  assert.equal(testUrl.port, "5433");
  assert.equal(testUrl.pathname, "/uniproxy_production_test");
  for (const [name, value] of Object.entries({
    DATABASE_URL: testUrl.href, UNIPROXY_CUSTOMER_MODE: "live", UNIPROXY_PRODUCTION_CHECKOUT_ENABLED: "false",
    NOWPAYMENTS_ENABLED: "false", NOWPAYMENTS_ENVIRONMENT: "production", NOWPAYMENTS_REQUEST_TIMEOUT_MS: "1000",
    NOWPAYMENTS_PRODUCTION_API_KEY: syntheticApiKey, NOWPAYMENTS_PRODUCTION_IPN_SECRET: syntheticSecret,
    NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL: callback, NOWPAYMENTS_SANDBOX_IPN_SECRET: sandboxSecret,
    NOWPAYMENTS_SANDBOX_API_KEY: "sandbox-api-fixture", PROXY_MARKUP_PERCENT: "12",
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }

  const database = getDatabase();
  t.after(() => database.$disconnect());
  const customer = await database.user.create({ data: {
    email: `${randomUUID()}@example.test`, role: "CUSTOMER", passwordHash: "test-only",
  } });
  const catalog = mapCatProxiesCatalog([{
    id: "test-ipv6", title: "IPv6 test package", proxyType: "Ipv6p", bandwidth: 100, ips: null,
    speed: null, days: 30, price: 20, hidden: false,
  }], "listed-price-provisional");
  const deps = {
    readRequestUser: async () => customer, getDatabase: () => database,
    getCheckoutCatalog: async () => ({ source: "catproxies", freshness: "fresh", catalog }),
    savePayableOrder, findOrderSubmission, createPaymentWithAttempt,
    checkDatacenterCountryStock: () => assert.fail("Unexpected stock call"),
  };
  function checkoutForm() {
    const form = new FormData();
    form.set("idempotencyKey", randomUUID());
    form.set("selection", "product=ipv6&plan=traffic&offer=100&quoted=2240");
    form.set("expectedAmountCents", "1");
    form.set("environment", "SANDBOX");
    return form;
  }
  const submit = (form) => createHostedCheckout(environment, form, { customerId: customer.id }, deps);

  const invoices = [];
  const observations = new Map();
  let nextId = randomInt(1_000_000_000, 9_000_000_000);
  let lostResponse = false;
  const mock = t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(new Headers(request.headers).get("x-api-key"), syntheticApiKey);
    if (request.method === "POST") {
      assert.equal(url, "https://api.nowpayments.io/v1/invoice");
      const input = JSON.parse(request.body);
      assert.equal(input.price_amount, 22.40);
      assert.equal(input.price_currency, "usd");
      assert.equal(input.ipn_callback_url, callback);
      assert.equal(input.success_url, "https://merchant.example.test/dashboard/payments");
      assert.equal(input.cancel_url, input.success_url);
      const invoice = { id: String(nextId++), reference: input.order_id };
      invoices.push(invoice);
      if (lostResponse) throw new Error("Synthetic transport failure after dispatch");
      return Response.json({ id: invoice.id, price_amount: 22.4, price_currency: "usd", pay_currency: null,
        invoice_url: `https://nowpayments.io/payment/?iid=${invoice.id}` }, { status: 201 });
    }
    assert.equal(request.method, "GET");
    assert.match(url, /^https:\/\/api\.nowpayments\.io\/v1\/payment\/\d+$/);
    const observation = observations.get(url.split("/").at(-1));
    assert.ok(observation);
    return observation.status ? new Response(null, { status: observation.status }) : Response.json(observation);
  });

  function providerPayment(invoice, overrides = {}) {
    const value = {
      invoice_id: invoice.id, order_id: invoice.reference, payment_id: String(nextId++), payment_status: "finished",
      price_amount: 22.4, price_currency: "usd", pay_currency: "ltc", pay_amount: 0.125, actually_paid: 0.125, ...overrides,
    };
    observations.set(value.payment_id, value);
    return value;
  }
  function ipn(value, secret = syntheticSecret) {
    const body = JSON.stringify(value);
    const sorted = Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
    const signature = createHmac("sha512", secret).update(JSON.stringify(sorted)).digest("hex");
    return POST(new Request(callback, { method: "POST", body, headers: { "x-nowpayments-sig": signature } }));
  }

  const form = checkoutForm();
  assert.equal((await POST(new Request(callback, { method: "POST", body: "{}" }))).status, 503);
  assert.equal((await submit(form)).status, "disabled");
  await assert.rejects(processReconciliationBatch(database, environment), { code: "disabled" });
  assert.equal(mock.mock.callCount(), 0);

  process.env.NOWPAYMENTS_ENABLED = "true";
  const unsigned = await POST(new Request(callback, { method: "POST", body: "{}" }));
  assert.equal(unsigned.status, 401);
  assert.deepEqual(await unsigned.json(), { error: "Invalid signature" });
  assert.equal((await submit(form)).status, "disabled");
  process.env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED = "true";
  const concurrent = await Promise.all([submit(form), submit(form)]);
  const created = concurrent.find(({ status }) => status === "created");
  assert.ok(created);
  assert.deepEqual(await submit(form), created);
  assert.equal(invoices.length, 1);
  assert.equal(await database.order.count({ where: { customerId: customer.id, paymentEnvironment: environment } }), 1);

  process.env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED = "false";
  const paid = providerPayment(invoices[0]);
  assert.equal((await ipn(paid, sandboxSecret)).status, 401);
  assert.equal((await ipn(paid)).status, 200);
  assert.equal((await ipn(Object.fromEntries(Object.entries(paid).reverse()))).status, 200);
  assert.equal(await database.paymentEvent.count({ where: { source: "IPN", environment, providerPaymentId: paid.payment_id } }), 1);
  assert.equal((await database.order.findUniqueOrThrow({ where: { id: created.orderId } })).status, "AWAITING_PAYMENT");
  assert.equal((await processReconciliationBatch(database, environment)).recorded, 1);
  const settled = await Promise.all([processSettlementBatch(database, environment), processSettlementBatch(database, environment)]);
  assert.equal(settled.reduce((total, item) => total + item.settled, 0), 1);
  assert.equal(settled.reduce((total, item) => total + item.failed, 0), 0);
  const payment = await database.payment.findUniqueOrThrow({ where: { id: created.paymentId } });
  assert.equal(payment.status, "SUCCEEDED");
  assert.ok(payment.settlementEventId);
  assert.equal((await database.order.findUniqueOrThrow({ where: { id: created.orderId } })).status, "PAID");
  assert.equal(await database.orderFulfillment.count({ where: { orderId: created.orderId } }), 0);

  const extra = providerPayment(invoices[0], { parent_payment_id: paid.payment_id });
  assert.equal((await ipn(extra)).status, 200);
  const refunded = { ...paid, payment_status: "refunded" };
  observations.set(paid.payment_id, refunded);
  assert.equal((await ipn(refunded)).status, 200);
  assert.equal((await processReconciliationBatch(database, environment)).recorded, 2);
  assert.equal(await database.paymentEvent.count({ where: { environment, source: "RECONCILIATION", processingStatus: "REVIEW_REQUIRED",
    providerPaymentId: { in: [paid.payment_id, extra.payment_id] } } }), 2);
  const suspended = await database.payment.findUniqueOrThrow({ where: { id: payment.id } });
  assert.ok(suspended.deliverySuspendedAt);
  assert.equal(suspended.settlementEventId, payment.settlementEventId);

  process.env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED = "true";
  lostResponse = true;
  const lostForm = checkoutForm();
  const lost = await submit(lostForm);
  assert.equal(lost.status, "unknown");
  assert.equal((await submit(lostForm)).status, "unknown");
  assert.equal(invoices.length, 2);
  const oldAttempt = await database.paymentAttempt.findFirstOrThrow({ where: { paymentId: lost.paymentId } });
  assert.equal(oldAttempt.creationStatus, "UNKNOWN");

  process.env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED = "false";
  const recovered = providerPayment(invoices[1]);
  await enqueueProductionPaymentRecovery(database, recovered.payment_id);
  observations.set(recovered.payment_id, { status: 429 });
  const retry = await processReconciliationBatch(database, environment);
  assert.equal(retry.throttled, true);
  assert.equal(retry.retryScheduled, 1);
  const job = await database.paymentEvent.findFirstOrThrow({ where: { source: "RECOVERY", providerPaymentId: recovered.payment_id } });
  assert.ok(job.retryAfter > new Date());
  assert.equal((await processReconciliationBatch(database, environment)).scanned, 0);
  await database.paymentEvent.update({ where: { id: job.id }, data: { retryAfter: new Date(0) } });
  observations.set(recovered.payment_id, recovered);
  assert.equal((await processReconciliationBatch(database, environment)).recorded, 1);
  const attempt = await database.paymentAttempt.findUniqueOrThrow({ where: { id: oldAttempt.id } });
  assert.equal(attempt.providerInvoiceId, recovered.invoice_id);
  assert.equal(attempt.creationStatus, "CREATED");
  assert.equal(attempt.invoiceUrl, null);
  assert.equal((await processSettlementBatch(database, environment)).settled, 1);
  assert.equal((await database.order.findUniqueOrThrow({ where: { id: lost.orderId } })).status, "PAID");
  assert.equal(await database.orderFulfillment.count({ where: { orderId: lost.orderId } }), 0);
  assert.equal(invoices.length, 2);

  const interrupted = validatePayableOrderRequest(checkoutForm(), catalog, environment);
  const receipt = await savePayableOrder(database, customer.id, interrupted.request, interrupted.order);
  const uncompleted = await createPaymentWithAttempt(database, customer, { environment, purpose: "ORDER_PAYMENT",
    orderId: receipt.id, idempotencyKey: receipt.id, expectedAmountCents: interrupted.order.sellingPriceCents });
  const interruptedId = uncompleted.attempts[0].id;
  await database.paymentAttempt.update({ where: { id: interruptedId }, data: {
    creationStatus: "REQUESTING", requestStartedAt: new Date(Date.now() - 6 * 60_000),
  } });
  assert.ok((await markInterruptedInvoices(database, environment)).count >= 1);
  assert.equal((await database.paymentAttempt.findUniqueOrThrow({ where: { id: interruptedId } })).creationStatus, "UNKNOWN");
  assert.equal(invoices.length, 2);
});
