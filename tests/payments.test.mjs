import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const { createNowPaymentsInvoice, getNowPaymentsPaymentStatus, inspectNowPaymentsProductionConfiguration,
  inspectNowPaymentsSandboxConfiguration, isNowPaymentsSandboxConfigured, readNowPaymentsSandboxIpnSecret } =
  loadModule("../app/lib/payments/nowpayments.server.ts");
const { verifyNowPaymentsIpnSignature } = loadModule("../app/lib/payments/ipn-signature.server.ts");
const sandboxKey = "sandbox-test-key";
const productionKey = "production-test-key";
const productionCallback = "https://merchant.example.test/api/payments/nowpayments/production/ipn";
const ipnSecret = "unit-test-ipn-secret";

function configure(context, overrides = {}) {
  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: sandboxKey,
    NOWPAYMENTS_PRODUCTION_API_KEY: productionKey,
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "10000",
    ...overrides,
  };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

function invoiceResponse(overrides = {}) {
  return {
    id: "invoice-456",
    invoice_url: "https://nowpayments.io/payment/?iid=invoice-456",
    price_amount: "19.99",
    price_currency: "usd",
    pay_currency: null,
    ...overrides,
  };
}

function paymentResponse(overrides = {}) {
  return {
    payment_id: 123456789,
    invoice_id: null,
    payment_status: "waiting",
    price_amount: 19.99,
    price_currency: "usd",
    pay_amount: 0.00012345,
    pay_currency: "btc",
    actually_paid: 0,
    ...overrides,
  };
}

test("sandbox invoices and callbacks require the explicit environment used by settlement", (context) => {
  configure(context, {
    UNIPROXY_CUSTOMER_MODE: "testing",
    NOWPAYMENTS_ENVIRONMENT: undefined,
    NOWPAYMENTS_SANDBOX_IPN_SECRET: ipnSecret,
    NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL: "https://preview.example.test/api/payments/nowpayments/sandbox/ipn",
  });

  assert.deepEqual(inspectNowPaymentsSandboxConfiguration(), ["NOWPAYMENTS_ENVIRONMENT"]);
  assert.equal(isNowPaymentsSandboxConfigured(), false);
  assert.equal(readNowPaymentsSandboxIpnSecret(), null);

  process.env.NOWPAYMENTS_ENVIRONMENT = "sandbox";
  assert.deepEqual(inspectNowPaymentsSandboxConfiguration(), []);
  assert.equal(isNowPaymentsSandboxConfigured(), true);
  assert.equal(readNowPaymentsSandboxIpnSecret(), ipnSecret);

  process.env.NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL += "?unexpected=true";
  process.env.NOWPAYMENTS_REQUEST_TIMEOUT_MS = "0";
  assert.deepEqual(inspectNowPaymentsSandboxConfiguration(), [
    "NOWPAYMENTS_REQUEST_TIMEOUT_MS", "NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL",
  ]);
  assert.equal(isNowPaymentsSandboxConfigured(), false);
});

test("creates a hosted invoice with x-api-key and exact cents serialization", async (context) => {
  configure(context);
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(
    invoiceResponse({ id: 456, price_amount: 19.99 }), { status: 201 },
  ));

  assert.deepEqual(await createNowPaymentsInvoice({
    priceAmountCents: 1999,
    priceCurrency: "usd",
    orderId: "UP-123",
    successUrl: "https://shop.example/success",
  }), invoiceResponse({ id: "456" }));

  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "https://api-sandbox.nowpayments.io/v1/invoice");
  assert.equal(options.method, "POST");
  assert.equal(new Headers(options.headers).get("x-api-key"), sandboxKey);
  assert.equal(new Headers(options.headers).get("Content-Type"), "application/json");
  assert.match(options.body, /"price_amount":19\.99/);
  assert.deepEqual(JSON.parse(options.body), {
    price_amount: 19.99,
    price_currency: "usd",
    order_id: "UP-123",
    success_url: "https://shop.example/success",
  });
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
});

test("rejects disabled and invalid invoice requests without network access", async (context) => {
  configure(context, { NOWPAYMENTS_ENABLED: "false" });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(invoiceResponse(), { status: 201 }));

  await assert.rejects(createNowPaymentsInvoice({ priceAmountCents: 1, priceCurrency: "usd" }), {
    name: "NowPaymentsError", code: "disabled",
  });
  process.env.NOWPAYMENTS_ENABLED = "true";
  await assert.rejects(createNowPaymentsInvoice({ priceAmountCents: 1.5, priceCurrency: "usd" }), {
    name: "NowPaymentsError", code: "invalid_request",
  });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("retrieves a validated payment status without invoice callback configuration", async (context) => {
  configure(context, { NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL: undefined, NOWPAYMENTS_SANDBOX_IPN_SECRET: undefined });
  const response = paymentResponse({ payment_id: 1234567890123, price_amount: "123.450000001" });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(response));

  assert.deepEqual(await getNowPaymentsPaymentStatus(1234567890123, "sandbox"), {
    ...response, pay_amount: "0.00012345", actually_paid: "0",
  });
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "https://api-sandbox.nowpayments.io/v1/payment/1234567890123");
  assert.equal(options.method, "GET");
  assert.equal(new Headers(options.headers).get("x-api-key"), sandboxKey);
});

test("preserves exact decimals from the provider before rounding, including scientific notation", async (context) => {
  configure(context);
  context.mock.method(globalThis, "fetch", async () => new Response(
    '{"payment_id":123,"payment_status":"finished","price_amount":19.990000000000000001,"pay_amount":1.23e-8,"actually_paid":0.000000012299999999999999999}',
  ));
  const payment = await getNowPaymentsPaymentStatus(123, "sandbox");
  assert.equal(payment.price_amount, "19.990000000000000001");
  assert.equal(payment.pay_amount, "0.0000000123");
  assert.equal(payment.actually_paid, "0.000000012299999999999999999");
});

test("uses an abort timeout for requests", { timeout: 2000 }, async (context) => {
  configure(context, { NOWPAYMENTS_REQUEST_TIMEOUT_MS: "25" });
  const fetchMock = context.mock.method(globalThis, "fetch", async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));

  await assert.rejects(getNowPaymentsPaymentStatus("123"), { name: "NowPaymentsError", code: "timeout" });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[1].signal.aborted, true);
});

test("sanitizes supplier HTTP failures and does not retry invoice creation", async (context) => {
  configure(context);
  let bodyReads = 0;
  const fetchMock = context.mock.method(globalThis, "fetch", async () => {
    const response = Response.json({ message: `private response ${sandboxKey}` }, { status: 500 });
    response.json = async () => { bodyReads += 1; };
    return response;
  });

  await assert.rejects(createNowPaymentsInvoice({ priceAmountCents: 1999, priceCurrency: "usd" }), {
    name: "NowPaymentsError",
    code: "supplier_error",
    status: 500,
    message: "The NOWPayments API is temporarily unavailable.",
  });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(bodyReads, 0);
});

test("rejects malformed JSON and malformed invoice or status responses", async (context) => {
  configure(context);
  let response;
  context.mock.method(globalThis, "fetch", async () => response);

  for (const malformed of [
    new Response("{invalid"),
    Response.json(invoiceResponse({ invoice_url: "javascript:alert(1)" }), { status: 201 }),
    Response.json(invoiceResponse({ price_amount: "not-an-amount" }), { status: 201 }),
  ]) {
    response = malformed;
    await assert.rejects(createNowPaymentsInvoice({ priceAmountCents: 1999, priceCurrency: "usd" }), {
      name: "NowPaymentsError", code: "invalid_response",
    });
  }

  for (const malformed of [
    Response.json({ ...paymentResponse(), payment_id: Number.MAX_SAFE_INTEGER + 1 }),
    Response.json({ ...paymentResponse(), payment_status: "unknown" }),
    Response.json({ ...paymentResponse(), pay_amount: "1.2e8" }),
  ]) {
    response = malformed;
    await assert.rejects(getNowPaymentsPaymentStatus("123"), {
      name: "NowPaymentsError", code: "invalid_response",
    });
  }
});

test("accepts hosted invoices whose pay_currency is null, empty or omitted", async (context) => {
  configure(context);
  let body;
  let status = 201;
  context.mock.method(globalThis, "fetch", async () => Response.json(body, { status }));
  const input = { priceAmountCents: 1999, priceCurrency: "usd" };

  // JSON.stringify drops undefined, so this is the response shape with the key absent.
  for (const pay_currency of [undefined, null, ""]) {
    body = invoiceResponse({ pay_currency });
    assert.equal((await createNowPaymentsInvoice(input)).pay_currency, null);
  }
  status = 200;
  assert.deepEqual(await createNowPaymentsInvoice(input), invoiceResponse());
});

test("accepts the create-invoice example published by NOWPayments", async (context) => {
  configure(context);
  context.mock.method(globalThis, "fetch", async () => Response.json({
    id: "4522625843", order_id: "RGDBP-21314", order_description: "Apple Macbook Pro 2019 x 1",
    price_amount: "1000", price_currency: "usd", pay_currency: null,
    ipn_callback_url: "https://nowpayments.io", invoice_url: "https://nowpayments.io/payment/?iid=4522625843",
    success_url: "https://nowpayments.io", cancel_url: "https://nowpayments.io",
    created_at: "2020-12-22T15:05:58.290Z", updated_at: "2020-12-22T15:05:58.290Z",
  }, { status: 201 }));
  assert.deepEqual(await createNowPaymentsInvoice({ priceAmountCents: 100000, priceCurrency: "usd" }), {
    id: "4522625843", invoice_url: "https://nowpayments.io/payment/?iid=4522625843",
    price_amount: "1000", price_currency: "usd", pay_currency: null,
  });
});

test("identifies the rejected invoice field without exposing provider content", async (context) => {
  configure(context);
  let response;
  const fetchMock = context.mock.method(globalThis, "fetch", async () => response);
  const json = (overrides, status = 201) => Response.json(invoiceResponse(overrides), { status });
  const secret = "private-provider-value";

  const cases = [
    [new Response(`{${secret}`, { status: 201 }), "json_invalid"],
    [new Response(null, { status: 201 }), "json_invalid"],
    [Response.json([secret], { status: 201 }), "body_invalid"],
    [new Response(null, { status: 204 }), "http_204"],
    [json({}, 202), "http_202"],
    [json({ id: undefined }), "id_missing"],
    [json({ id: ` ${secret}` }), "id_invalid"],
    [json({ invoice_url: null }), "invoice_url_missing"],
    [json({ invoice_url: `http://${secret}.test/` }), "invoice_url_invalid"],
    [json({ price_amount: undefined }), "price_amount_missing"],
    [json({ price_amount: secret }), "price_amount_invalid"],
    [json({ price_amount: -1 }), "price_amount_invalid"],
    [json({ price_currency: undefined }), "price_currency_missing"],
    [json({ price_currency: secret }), "price_currency_invalid"],
    [json({ pay_currency: secret }), "pay_currency_invalid"],
    [json({ pay_currency: 1 }), "pay_currency_invalid"],
  ];
  for (const [body, reason] of cases) {
    response = body;
    await assert.rejects(createNowPaymentsInvoice({ priceAmountCents: 1999, priceCurrency: "usd" }), (error) => {
      assert.equal(error.code, "invalid_response", reason);
      assert.equal(error.diagnosticCode, `invalid_response_${reason}`);
      assert.match(error.diagnosticCode, /^[a-z][a-z0-9_]{0,63}$/);
      assert.equal(`${error.message} ${JSON.stringify(error)}`.includes(secret), false);
      return true;
    });
  }
  assert.equal(fetchMock.mock.callCount(), cases.length);
});

test("isolates sandbox and production URLs and credentials", async (context) => {
  configure(context, {
    UNIPROXY_CUSTOMER_MODE: "live", UNIPROXY_PRODUCTION_CHECKOUT_ENABLED: "false",
    NOWPAYMENTS_PRODUCTION_IPN_SECRET: "synthetic-production-secret", NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL: productionCallback,
  });
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json(paymentResponse()));

  await getNowPaymentsPaymentStatus("sandbox-payment");
  process.env.NOWPAYMENTS_ENVIRONMENT = "production";
  await assert.rejects(getNowPaymentsPaymentStatus("production-payment"), { code: "configuration" });
  await getNowPaymentsPaymentStatus("production-payment", "production");

  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => url), [
    "https://api-sandbox.nowpayments.io/v1/payment/sandbox-payment",
    "https://api.nowpayments.io/v1/payment/production-payment",
  ]);
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [, options] }) => new Headers(options.headers).get("x-api-key")), [
    sandboxKey,
    productionKey,
  ]);
});

test("rejects production invoice creation before reaching the HTTP transport", async (context) => {
  configure(context, { NOWPAYMENTS_ENVIRONMENT: "production" });
  const fetchMock = context.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network request"));
  const invoice = { priceAmountCents: 1999, priceCurrency: "usd" };
  await assert.rejects(createNowPaymentsInvoice(invoice), { code: "production_locked" });
  await assert.rejects(createNowPaymentsInvoice(invoice, "production"), { code: "production_locked" });
  await assert.rejects(createNowPaymentsInvoice(invoice, "sandbox"), { code: "configuration" });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("production config preflight reports isolation problems without echoing configuration", (context) => {
  const fetchMock = context.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network request"));
  assert.deepEqual(inspectNowPaymentsProductionConfiguration({}), {
    configurationValid: false, invoiceCreationLocked: true, processingEnabled: false,
    problems: ["NOWPAYMENTS_PRODUCTION_API_KEY", "NOWPAYMENTS_PRODUCTION_IPN_SECRET", "NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL"],
  });
  const valid = {
    NOWPAYMENTS_PRODUCTION_API_KEY: productionKey,
    NOWPAYMENTS_PRODUCTION_IPN_SECRET: "synthetic-production-secret",
    NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL: "https://preview.example.test/api/payments/nowpayments/production/ipn",
  };
  assert.deepEqual(inspectNowPaymentsProductionConfiguration(valid), {
    configurationValid: true, invoiceCreationLocked: true, processingEnabled: false, problems: [],
  });
  assert.deepEqual(inspectNowPaymentsProductionConfiguration({
    ...valid, NOWPAYMENTS_SANDBOX_API_KEY: productionKey, NOWPAYMENTS_SANDBOX_IPN_SECRET: valid.NOWPAYMENTS_PRODUCTION_IPN_SECRET,
    NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL: `${valid.NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL}?secret=value`,
    NOWPAYMENTS_ENABLED: "true", NOWPAYMENTS_ENVIRONMENT: "production",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "0",
  }).problems, ["NOWPAYMENTS_PRODUCTION_API_KEY", "NOWPAYMENTS_PRODUCTION_IPN_SECRET", "NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL", "NOWPAYMENTS_REQUEST_TIMEOUT_MS"]);
  assert.equal(fetchMock.mock.callCount(), 0);
});

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortObject(value[key])]));
  }
  return value;
}

function signPayload(value, secret = ipnSecret) {
  return createHmac("sha512", secret).update(JSON.stringify(sortObject(value))).digest("hex");
}

test("verifies valid signatures and rejects missing, malformed, or invalid signatures", () => {
  const payload = {
    payment_id: 1234567890123,
    payment_status: "finished",
    price_amount: 12.34,
    pay_amount: 0.0000000123456789,
  };
  const rawPayload = JSON.stringify(payload);
  const signature = signPayload(payload);

  assert.equal(verifyNowPaymentsIpnSignature(rawPayload, new Headers({ "x-nowpayments-sig": signature }), ipnSecret), true);
  assert.equal(verifyNowPaymentsIpnSignature(rawPayload, new Headers(), ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(rawPayload, new Headers({ "x-nowpayments-sig": "not-a-signature" }), ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(rawPayload, new Headers({ "x-nowpayments-sig": "0".repeat(128) }), ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(rawPayload, new Headers({ "x-nowpayments-sig": signature }), ""), false);
});

test("rejects modified and malformed callback payloads", () => {
  const payload = {
    payment_id: "12345678901234567890",
    payment_status: "finished",
    price_amount: 12.34,
    fee: { serviceFee: 0, currency: "btc", depositFee: 0.00000001, withdrawalFee: 0 },
    payment_extra_ids: [1, 2],
  };
  const signature = signPayload(payload);
  const headers = new Headers({ "x-nowpayments-sig": signature });

  assert.equal(verifyNowPaymentsIpnSignature(JSON.stringify({ ...payload, price_amount: 12.35 }), headers, ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature("{invalid", headers, ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature("[]", headers, ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(JSON.stringify({ ...payload, payment_id: Number.MAX_SAFE_INTEGER + 1 }), headers, ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(JSON.stringify({ ...payload, payment_status: "unknown" }), headers, ipnSecret), false);
  assert.equal(verifyNowPaymentsIpnSignature(JSON.stringify({ ...payload, price_amount: "12.3e1" }), headers, ipnSecret), false);
});
