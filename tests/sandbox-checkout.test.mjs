import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const loadModule = createRequire(import.meta.url);
delete process.env.PROXY_MARKUP_PERCENT;
const { mapCatProxiesCatalog } = loadModule("../app/lib/supplier/catalog-mapping.server.ts");
const { createSandboxCheckout } = loadModule("../app/lib/orders/sandbox-checkout.server.ts");

const catalog = mapCatProxiesCatalog([{
  id: "supplier-ipv6-traffic-package", title: "Supplier IPv6 Bandwidth", proxyType: "Ipv6p",
  bandwidth: 100, ips: null, speed: null, days: 30, price: 20, hidden: false,
}, {
  id: "supplier-datacenter-package", title: "Supplier Datacenter", proxyType: "DatacenterP",
  bandwidth: 1000, ips: 1000, speed: null, days: 30, price: 37, hidden: false,
}], "listed-price-provisional");
const invoiceUrl = "https://nowpayments.io/payment/?iid=mock-invoice";
const callbackUrl = "https://sandbox.example.test/api/payments/nowpayments/sandbox/ipn";
const flag = "UNIPROXY_SANDBOX_CHECKOUT_ENABLED";
const datacenterSelection = "product=datacenter&plan=datacenter&offer=30.1000.1000";

function setup(t, expectedAmountCents = 2240) {
  for (const [key, value] of Object.entries({
    [flag]: "true", NOWPAYMENTS_ENABLED: "true", NOWPAYMENTS_ENVIRONMENT: "sandbox",
    UNIPROXY_CUSTOMER_MODE: "testing", NOWPAYMENTS_SANDBOX_API_KEY: "mock-key", NOWPAYMENTS_REQUEST_TIMEOUT_MS: "1000",
    NOWPAYMENTS_SANDBOX_IPN_SECRET: "mock-ipn-secret", NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL: callbackUrl,
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const customer = { id: randomUUID(), role: "CUSTOMER" };
  const state = { customer, source: "catproxies", freshness: "fresh", catalog, stock: { ok: true } };
  const orderId = randomUUID();
  const payment = { id: randomUUID(), customerId: customer.id, expectedAmountCents, status: "PENDING" };
  const attempt = {
    id: randomUUID(), environment: "SANDBOX", creationStatus: "PREPARED", reference: "UPA-MOCK", providerPayments: [],
    requestSnapshot: { priceAmountCents: expectedAmountCents, price_currency: "usd", order_id: "UPA-MOCK" },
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
    checkDatacenterCountryStock: t.mock.fn(async () => state.stock),
    findOrderSubmission: t.mock.fn(async (_db, owner, request) => {
      assert.equal(owner, customer.id);
      if (!state.savedFingerprint) return null;
      return state.savedFingerprint === request.requestFingerprint ? { id: orderId } : { error: "Conflicting checkout" };
    }),
    savePayableOrder: t.mock.fn(async (_db, owner, request, order) => {
      assert.equal(owner, customer.id);
      assert.equal(request.idempotencyKey, form.get("idempotencyKey"));
      assert.equal(order.sellingPriceCents, expectedAmountCents);
      assert.equal(order.mode, "PAYABLE");
      if (state.orderConflict) return { error: "Conflicting checkout" };
      state.savedFingerprint = request.requestFingerprint;
      return { id: orderId };
    }),
    createPaymentWithAttempt: t.mock.fn(async (_db, owner, input) => {
      assert.equal(owner.id, customer.id);
      assert.deepEqual(input, {
        purpose: "ORDER_PAYMENT", environment: "SANDBOX", orderId,
        expectedAmountCents, idempotencyKey: orderId,
      });
      if (state.failPayment) throw new Error("payment store unavailable");
      return { ...payment, attempts: [{ ...attempt }] };
    }),
  };
  const fetch = t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url, "https://api-sandbox.nowpayments.io/v1/invoice");
    assert.equal(request.method, "POST");
    assert.deepEqual(JSON.parse(request.body), {
      price_amount: expectedAmountCents / 100, price_currency: "usd", order_id: "UPA-MOCK", ipn_callback_url: callbackUrl,
      success_url: new URL("/dashboard/payments", callbackUrl).href,
      cancel_url: new URL("/dashboard/payments", callbackUrl).href,
    });
    if (state.failProvider) throw new Error("network failure");
    return Response.json({
      id: "mock-invoice", invoice_url: invoiceUrl, price_amount: (expectedAmountCents / 100).toFixed(2), price_currency: "usd", pay_currency: null,
    }, { status: 201 });
  });

  return { state, customer, dependencies, fetch, form, orderId, payment, attempt,
    submit: () => createSandboxCheckout(form, dependencies) };
}

test("requires testing mode, an explicit flag, a customer session and sandbox payment configuration", async (t) => {
  const { state, customer, dependencies, submit, fetch } = setup(t);
  delete process.env[flag];
  assert.equal((await submit()).status, "disabled");
  assert.equal(dependencies.readRequestUser.mock.callCount(), 0);
  process.env[flag] = "true";
  for (const mode of ["", "preview", "live"]) {
    process.env.UNIPROXY_CUSTOMER_MODE = mode;
    assert.equal((await submit()).status, "disabled");
  }
  assert.equal(dependencies.readRequestUser.mock.callCount(), 0);
  process.env.UNIPROXY_CUSTOMER_MODE = "testing";
  state.customer = null;
  assert.equal((await submit()).status, "forbidden");
  state.customer = { ...customer, role: "ADMIN" };
  assert.equal((await submit()).status, "forbidden");
  state.customer = customer;
  process.env.NOWPAYMENTS_ENVIRONMENT = "production";
  assert.equal((await submit()).status, "unavailable");
  process.env.NOWPAYMENTS_ENVIRONMENT = "sandbox";
  delete process.env.NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL;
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
  ]) {
    form.set("selection", selection);
    assert.equal((await submit()).status, "invalid_checkout");
  }
  assert.equal(dependencies.getDatabase.mock.callCount(), 0);
  assert.equal(dependencies.checkDatacenterCountryStock.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Datacenter needs a confirmed quote and fresh stock in each selected country before writing", async (t) => {
  const { state, form, dependencies, submit, fetch } = setup(t, 4144);
  form.set("allocation.us", "600");
  form.set("allocation.br", "400");
  form.set("selection", `${datacenterSelection}&quoted=4143`);
  assert.equal((await submit()).priceChanged, true);
  assert.equal(dependencies.checkDatacenterCountryStock.mock.callCount(), 0);

  form.set("selection", `${datacenterSelection}&quoted=4144`);
  form.set("allocation.br", "399");
  assert.match((await submit()).error, /allocate exactly 1,000/i);
  assert.equal(dependencies.checkDatacenterCountryStock.mock.callCount(), 0);
  form.set("allocation.br", "400");

  for (const code of ["stock_unavailable", "insufficient_stock", "unsupported_country"]) {
    state.stock = { ok: false, code, error: `Datacenter stock check failed: ${code}` };
    assert.equal((await submit()).error, state.stock.error);
  }
  assert.deepEqual(dependencies.checkDatacenterCountryStock.mock.calls.map(({ arguments: args }) => args[0]),
    Array.from({ length: 3 }, () => ({ US: 600, BR: 400 })));
  assert.equal(dependencies.savePayableOrder.mock.callCount(), 0);
  assert.equal(dependencies.createPaymentWithAttempt.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Datacenter retries reuse a saved allocation and invoice after stock changes", async (t) => {
  const { state, form, dependencies, submit, fetch, orderId, payment } = setup(t, 5180);
  form.set("selection", `${datacenterSelection}&extra=priority:1&quoted=5180`);
  form.set("allocation.us", "600");
  form.set("allocation.br", "400");
  state.failPayment = true;
  assert.equal((await submit()).orderId, orderId);
  const order = dependencies.savePayableOrder.mock.calls[0].arguments[3];
  assert.equal(order.productType, "DATACENTER");
  assert.deepEqual(order.countryAllocation, { US: 600, BR: 400 });

  state.failPayment = false;
  state.stock = { ok: false, code: "stock_unavailable", error: "Stock unavailable" };
  const created = { status: "created", orderId, paymentId: payment.id, invoiceId: "mock-invoice", invoiceUrl };
  assert.deepEqual(await submit(), created);
  assert.deepEqual(await submit(), created);
  form.set("allocation.us", "601");
  form.set("allocation.br", "399");
  assert.equal((await submit()).status, "conflict");
  assert.equal(dependencies.checkDatacenterCountryStock.mock.callCount(), 1);
  assert.equal(dependencies.savePayableOrder.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 1);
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

function loadCheckoutAction(t, submit) {
  const service = loadModule.resolve("../app/lib/orders/sandbox-checkout.server.ts");
  const action = loadModule.resolve("../app/lib/orders/sandbox-checkout.actions.ts");
  const original = loadModule.cache[service];
  loadModule.cache[service] = { ...original, exports: { ...original.exports, createSandboxCheckout: submit } };
  t.after(() => {
    loadModule.cache[service] = original;
    delete loadModule.cache[action];
  });
  return loadModule(action).startSandboxCheckout;
}

function redirectsTo(url) {
  return (error) => error.digest?.startsWith("NEXT_REDIRECT;") && error.digest.split(";")[2] === url;
}

test("the checkout action checks the flag and rejects a switched account before loading the catalog", async (t) => {
  const { customer, state, dependencies, form } = setup(t);
  const action = loadCheckoutAction(t, (data, _, checkout) => createSandboxCheckout(data, dependencies, checkout));
  const submit = () => action(customer.id, { error: "" }, form);

  process.env[flag] = "false";
  assert.match((await submit()).error, /disabled/i);
  process.env[flag] = "true";
  state.customer = { id: randomUUID(), role: "CUSTOMER" };
  assert.match((await submit()).error, /account changed/i);
  assert.equal(dependencies.getCheckoutCatalog.mock.callCount(), 0);
});

test("the checkout action sends a stale quote back for confirmation before writing", async (t) => {
  const { customer, dependencies, fetch, form } = setup(t);
  const action = loadCheckoutAction(t, (data, _, checkout) => createSandboxCheckout(data, dependencies, checkout));
  form.set("selection", "product=ipv6&plan=traffic&offer=100&quoted=2239");

  await assert.rejects(action(customer.id, { error: "" }, form),
    redirectsTo("/dashboard/buy/checkout?product=ipv6&plan=traffic&offer=100"));
  assert.equal(dependencies.getDatabase.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("the checkout action reports a recoverable error and redirects retries to the same invoice", async (t) => {
  const { customer, state, dependencies, fetch, form } = setup(t);
  const action = loadCheckoutAction(t, (data, _, checkout) => createSandboxCheckout(data, dependencies, checkout));
  const submit = (previousState = { error: "" }) => action(customer.id, previousState, form);

  state.failPayment = true;
  const failed = await submit();
  assert.match(failed.error, /retry/i);
  state.failPayment = false;
  await assert.rejects(submit(failed), redirectsTo(invoiceUrl));
  await assert.rejects(submit(), redirectsTo(invoiceUrl));
  assert.equal(fetch.mock.callCount(), 1);
});

test("the checkout action refuses unsafe invoice redirects", async (t) => {
  let url;
  const action = loadCheckoutAction(t, async () => ({ status: "created", invoiceUrl: url }));
  for (url of ["javascript:alert(1)", "http://nowpayments.io/", "https://nowpayments.io.example.test/",
    "https://user@nowpayments.io/", "https://nowpayments.io:444/"]) {
    assert.match((await action(randomUUID(), { error: "" }, new FormData())).error, /link is unavailable/i);
  }
});

test("the checkout quote only shows the payment form after price confirmation", () => {
  const { CheckoutQuote } = loadModule("../app/components/catalog/checkout-quote.tsx");
  const { SandboxPaymentForm, SandboxPaymentSubmit } = loadModule("../app/components/dashboard/sandbox-payment-form.tsx");
  const { getCheckoutContext } = loadModule("../app/lib/catalog/checkout-context.server.ts");
  const query = new URLSearchParams("product=ipv6&plan=traffic&offer=100");
  const key = randomUUID();
  const render = () => {
    const context = getCheckoutContext(query, catalog, "catproxies");
    const quote = createElement(CheckoutQuote, {
      context, description: "Sandbox checkout", reconfirmHref: `/dashboard/buy/checkout?${context.query}`,
    }, createElement(SandboxPaymentSubmit));
    return renderToStaticMarkup(context.quoteNeedsConfirmation ? quote : createElement(SandboxPaymentForm, {
      selection: context.query.toString(), idempotencyKey: key, checkoutAction: async () => ({ error: "" }),
    }, quote));
  };

  const unconfirmed = render();
  assert.match(unconfirmed, /Confirm current price/);
  assert.doesNotMatch(unconfirmed, /Pay in sandbox/);
  query.set("quoted", "2240");
  const confirmed = render();
  assert.match(confirmed, /<button\b(?![^>]*\bdisabled\b)[^>]*>Pay in sandbox<\/button>/);
  assert.match(confirmed, new RegExp(`name="idempotencyKey" value="${key}"`));
});

test("Datacenter availability and payment share the same country allocation fields", () => {
  const { CheckoutQuote } = loadModule("../app/components/catalog/checkout-quote.tsx");
  const { SandboxPaymentForm, SandboxPaymentSubmit } = loadModule("../app/components/dashboard/sandbox-payment-form.tsx");
  const { getCheckoutContext } = loadModule("../app/lib/catalog/checkout-context.server.ts");
  const context = getCheckoutContext(new URLSearchParams(`${datacenterSelection}&quoted=4144`), catalog, "catproxies");
  const quote = createElement(CheckoutQuote, {
    context, description: "Sandbox checkout", forSandbox: true,
    availabilityAction: async () => ({ ok: true, message: "Available" }),
    allocationLocations: [{ id: "us", label: "United States", available: 1000 }],
  }, createElement(SandboxPaymentSubmit));
  const markup = renderToStaticMarkup(createElement(SandboxPaymentForm, {
    selection: context.query.toString(), idempotencyKey: randomUUID(), checkoutAction: async () => ({ error: "" }),
  }, quote));

  assert.equal((markup.match(/<form\b/g) ?? []).length, 1);
  assert.match(markup, /<form\b[^]*name="allocation\.us"[^]*Check current availability[^]*Pay in sandbox[^]*<\/form>/);
  assert.match(markup, /<button\b[^>]*\bdisabled=""[^>]*>Pay in sandbox<\/button>/);
});

test("Datacenter payment is ready only when the package count fits the selected country pools", () => {
  const { getDatacenterAllocationStatus } = loadModule("../app/components/catalog/datacenter-allocation.tsx");
  const locations = [{ id: "us", label: "United States", available: 600 }, { id: "br", label: "Brazil", available: 500 }];
  const isReady = (allocations) => getDatacenterAllocationStatus(1000, locations, allocations).ready;

  assert.equal(isReady({ us: 600, br: 400 }), true);
  assert.equal(isReady({ us: 599, br: 400 }), false);
  assert.equal(isReady({ us: 600, br: 401 }), false);
  assert.equal(isReady({ us: 601, br: 399 }), false);
  assert.equal(isReady({ us: 600, de: 400 }), false);
});
