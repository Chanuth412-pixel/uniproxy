import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { chromium } from "playwright-core";
import * as prismaModule from "../app/generated/prisma/client.ts";
import * as signatureModule from "../app/lib/payments/ipn-signature.server.ts";

const { PrismaClient } = prismaModule.default ?? prismaModule;
const { canonicalizePaymentPayload } = signatureModule.default ?? signatureModule;
const invoiceUrl = "https://nowpayments.io/payment/?iid=fixture-invoice";
const callbackSecret = "local-browser-test-signing-key";
const invoiceApiKey = "local-browser-test-api-key";
const supplierApiKey = "cp_local-browser-fixture";
const selection = "product=ipv6&plan=traffic&offer=100";

function client(url) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), connectionTimeoutMillis: 5000 }) });
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function mockProvider() {
  let invoice;
  let invoiceRequests = 0;
  let paymentStatus = "waiting";
  let failure;
  const observation = () => ({
    payment_id: "fixture-payment", invoice_id: "fixture-invoice", order_id: invoice.order_id,
    price_amount: 22.40, price_currency: "usd", pay_currency: "btc",
    pay_amount: 0.00025, actually_paid: 0.00025, payment_status: paymentStatus,
  });
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      let code = 200;
      let body;
      if (url.pathname === "/api/v1/user/packages") {
        assert.equal(request.method, "GET");
        assert.equal(request.headers.authorization, `Bearer ${supplierApiKey}`);
        const proxyType = url.searchParams.get("proxyType");
        assert.ok(["Ipv6p", "DatacenterP"].includes(proxyType));
        const item = { id: `fixture-${proxyType}`, title: "Fixture package", proxyType,
          price: 20, bandwidth: 100, days: 30, speed: 0, ips: proxyType === "DatacenterP" ? 100 : null, hidden: false };
        body = { type: "response", message: "fixture", payload: { packages: [item] },
          pagination: { page: 1, pageSize: Number(url.searchParams.get("pageSize")), Total: 1, Pages: 1 } };
      } else if (url.pathname === "/api/v1/user/packages/datacenterp-countries") {
        assert.equal(request.method, "GET");
        assert.equal(request.headers.authorization, `Bearer ${supplierApiKey}`);
        body = { type: "response", message: "fixture", payload: [{ code: "US", name: "United States", available: 100 }] };
      } else if (url.pathname === "/v1/invoice") {
        assert.equal(request.method, "POST");
        assert.equal(request.headers["x-api-key"], invoiceApiKey);
        assert.equal(++invoiceRequests, 1);
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        invoice = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.equal(invoice.price_amount, 22.4);
        assert.equal(invoice.price_currency, "usd");
        assert.match(invoice.order_id, /^UPA-[A-F0-9]{32}$/);
        assert.equal(invoice.ipn_callback_url, "https://preview.example.test/api/payments/nowpayments/sandbox/ipn");
        code = 201;
        body = { id: "fixture-invoice", invoice_url: invoiceUrl, price_amount: 22.40, price_currency: "usd", pay_currency: null };
      } else if (url.pathname === "/v1/payment/fixture-payment") {
        assert.equal(request.method, "GET");
        assert.equal(request.headers["x-api-key"], invoiceApiKey);
        body = observation();
      } else {
        assert.fail("Unexpected mock provider route");
      }
      response.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    } catch (error) {
      failure = error;
      response.writeHead(500).end();
    }
  });
  const port = await listen(server);
  return {
    server, origin: `http://127.0.0.1:${port}`, invoiceRequests: () => invoiceRequests, providerFailure: () => failure,
    observe(status) { paymentStatus = status; return observation(); },
  };
}

function launch(args, environment) {
  const child = spawn(process.execPath, args, { env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output = (output + data).slice(-4000); });
  const finished = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { child, finished, output: () => output };
}

async function run(args, environment) {
  const process = launch(args, environment);
  const status = await process.finished;
  assert.equal(status, 0, `Test process failed: ${args.at(-1)}\n${process.output()}`);
  return process.output();
}

async function waitForApp(origin, app, signal) {
  for (let tries = 0; tries < 50; tries++) {
    assert.equal(app.child.exitCode, null, app.output());
    const result = await fetch(`${origin}/api/health/ready`, { signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]) }).catch(() => null);
    if (result?.ok) { await result.body?.cancel(); return; }
    await result?.body?.cancel();
    await delay(200, undefined, { signal });
  }
  assert.fail(`Local app readiness failed\n${app.output()}`);
}

async function openContext(browser, origin) {
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.href === invoiceUrl && route.request().isNavigationRequest()) {
      return route.fulfill({ contentType: "text/html", body: '<h1>Mock sandbox invoice</h1><button onclick="this.textContent=\'Mock payment finished\'">Simulate payment</button>' });
    }
    return route.abort();
  });
  return context;
}

async function enterAccount(page, origin, { email, password, register = false, checkout = false }) {
  await page.goto(`${origin}/${register ? "register" : "login"}${checkout ? `?${selection}` : ""}`);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: register ? "Create account" : "Log in", exact: true }).click();
}

test("browser checkout settles a mock invoice, delivers credentials and suspends delivery on refund", { timeout: 120_000 }, async (t) => {
  const source = new URL(process.env.ORDER_TEST_DATABASE_URL ?? "http://invalid.test");
  assert.ok(["postgresql:", "postgres:"].includes(source.protocol), "Set ORDER_TEST_DATABASE_URL to the isolated order test database");
  assert.equal(source.hostname, "127.0.0.1");
  assert.equal(source.port, "5433");
  assert.equal(source.pathname, "/uniproxy_order_test");
  const isolatedName = `uniproxy_browser_${randomBytes(8).toString("hex")}`;
  const target = new URL(source);
  target.pathname = `/${isolatedName}`;
  const control = client(source);
  let database;
  let app;
  let browser;
  let fixtures;
  let created = false;
  try {
    await control.$executeRawUnsafe(`CREATE DATABASE "${isolatedName}"`);
    created = true;
    fixtures = await mockProvider();
    const environment = {
      ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NODE_OPTIONS: "",
      DATABASE_URL: target.toString(), UNIPROXY_BROWSER_PROVIDER_ORIGIN: fixtures.origin,
      UNIPROXY_CATALOG_SOURCE: "catproxies", CATPROXIES_SELLING_PRICE_POLICY: "listed-price-provisional",
      CATPROXIES_API_KEY: supplierApiKey, PROXY_MARKUP_PERCENT: "12",
      UNIPROXY_SANDBOX_CHECKOUT_ENABLED: "true", NOWPAYMENTS_ENABLED: "true", NOWPAYMENTS_ENVIRONMENT: "sandbox",
      NOWPAYMENTS_SANDBOX_API_KEY: invoiceApiKey, NOWPAYMENTS_SANDBOX_IPN_SECRET: callbackSecret,
      NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL: "https://preview.example.test/api/payments/nowpayments/sandbox/ipn",
      NOWPAYMENTS_PRODUCTION_API_KEY: "", NOWPAYMENTS_PRODUCTION_IPN_SECRET: "",
      UNIPROXY_PROXY_CREDENTIAL_KEY_ID: "fixture", UNIPROXY_PROXY_CREDENTIAL_KEYS: JSON.stringify({ fixture: randomBytes(32).toString("hex") }),
    };
    await run(["node_modules/prisma/build/index.js", "migrate", "deploy"], environment);
    database = client(target);
    const socket = createSocket();
    const port = await listen(socket);
    await close(socket);
    const origin = `http://127.0.0.1:${port}`;
    const preload = ["--import", "./tests/fixtures/browser-provider-fetch.mjs"];
    const tsx = ["node_modules/tsx/dist/cli.mjs", "--tsconfig", "tests/tsconfig.orders.json"];
    const workerEnvironment = { ...environment, NODE_OPTIONS: "--import=./tests/fixtures/browser-provider-fetch.mjs" };
    app = launch([...preload, "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], environment);
    await waitForApp(origin, app, t.signal);
    browser = await chromium.launch({ channel: process.env.UNIPROXY_TEST_BROWSER ?? "msedge", chromiumSandbox: true });

    const password = `Fixture!${randomUUID()}`;
    const email = "owner@example.test";
    const owner = await openContext(browser, origin);
    const page = await owner.newPage();
    await page.goto(`${origin}/proxies/datacenter`);
    await page.getByText("100 IPs currently available").waitFor();
    await page.goto(`${origin}/checkout-preview?product=datacenter&plan=datacenter&offer=30.100.100&quoted=2240`);
    await page.getByRole("spinbutton", { name: /United States/ }).fill("100");
    await page.getByRole("button", { name: "Check current availability" }).click();
    await page.getByText(/Available now/).waitFor();
    await enterAccount(page, origin, { email, password, register: true, checkout: true });
    await page.waitForURL("**/checkout-preview?**");
    await page.getByRole("link", { name: "Confirm current price" }).click();
    await page.getByRole("link", { name: "Continue to checkout" }).click();
    assert.equal(await page.getByTestId("checkout-selling-total").textContent(), "$22.40");
    await page.getByRole("button", { name: "Pay in sandbox" }).click();
    await page.getByRole("heading", { name: "Mock sandbox invoice" }).waitFor();
    await page.getByRole("button", { name: "Simulate payment" }).click();
    await page.getByRole("button", { name: "Mock payment finished" }).waitFor();

    async function deliverCallback(status) {
      const payload = fixtures.observe(status);
      const signature = createHmac("sha512", callbackSecret).update(canonicalizePaymentPayload(payload)).digest("hex");
      for (let repetition = 0; repetition < 2; repetition++) {
        const response = await fetch(`${origin}/api/payments/nowpayments/sandbox/ipn`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-nowpayments-sig": signature }, body: JSON.stringify(payload),
        });
        assert.equal(response.status, 200);
        await response.body?.cancel();
      }
      await run([...tsx, "scripts/reconcile-payments.ts", "--run-sandbox"], workerEnvironment);
    }

    await page.goto(`${origin}/dashboard/payments`);
    assert.equal(await page.getByRole("link", { name: /Resume sandbox payment/ }).getAttribute("href"), invoiceUrl);
    const unsigned = await fetch(`${origin}/api/payments/nowpayments/sandbox/ipn`, { method: "POST", body: "{}" });
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.headers.has("www-authenticate"), false);
    assert.deepEqual(await unsigned.json(), { error: "Invalid signature" });
    await deliverCallback("finished");
    await page.reload();
    assert.equal(await page.getByRole("link", { name: /Resume sandbox payment/ }).count(), 0);
    await run([...tsx, "scripts/reconcile-payments.ts", "--run-settlement-sandbox"], workerEnvironment);
    const worker = await run([...tsx, "scripts/process-fulfillment.ts", "--once"], workerEnvironment);
    assert.deepEqual(JSON.parse(worker), { completed: 1, reviewRequired: 0 });
    const retry = await run([...tsx, "scripts/process-fulfillment.ts", "--once"], workerEnvironment);
    assert.deepEqual(JSON.parse(retry), { completed: 0, reviewRequired: 0 });
    assert.equal(fixtures.invoiceRequests(), 1);
    assert.equal(fixtures.providerFailure(), undefined);
    await page.reload();
    await page.getByText("Paid", { exact: true }).waitFor();

    const order = await database.order.findFirstOrThrow({ where: { customer: { email } }, select: { id: true, reference: true } });
    await page.goto(`${origin}/dashboard/proxies`);
    const downloadLink = page.getByRole("link", { name: "Download sandbox credentials" });
    const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
    assert.equal(download.suggestedFilename(), "uniproxy-credentials.json");
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const bundle = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(bundle.proxy.host, "proxy.uniproxy.invalid");
    assert.equal(bundle.proxy.password.length, 48);

    const second = await openContext(browser, origin);
    const otherPage = await second.newPage();
    await enterAccount(otherPage, origin, { email: "other@example.test", password, register: true });
    await otherPage.waitForURL("**/dashboard");
    await otherPage.goto(`${origin}/dashboard/payments`);
    await otherPage.getByText("Your payment history will appear here.").waitFor();
    await otherPage.goto(`${origin}/dashboard/orders/${order.id}`);
    await otherPage.getByRole("heading", { name: "Order unavailable" }).waitFor();
    assert.equal((await second.request.get(`${origin}/api/proxies/${order.id}/credentials`)).status(), 404);
    await otherPage.goto(`${origin}/admin`);
    assert.equal(await otherPage.getByRole("heading", { name: "Recent fulfillment jobs" }).count(), 0);

    await deliverCallback("refunded");
    await page.reload();
    await page.getByText("Delivery suspended", { exact: true }).waitFor();
    assert.equal(await downloadLink.count(), 0);
    assert.equal((await owner.request.get(`${origin}/api/proxies/${order.id}/credentials`)).status(), 404);
    await page.goto(`${origin}/dashboard/payments`);
    await page.getByText("Refund reported", { exact: true }).waitFor();

    const adminEmail = "admin@example.test";
    await run([...tsx, "scripts/create-admin.ts"], { ...workerEnvironment, ADMIN_EMAIL: adminEmail, ADMIN_PASSWORD: password });
    const admin = await openContext(browser, origin);
    const adminPage = await admin.newPage();
    await enterAccount(adminPage, origin, { email: adminEmail, password });
    await adminPage.waitForURL("**/admin");
    await adminPage.getByRole("heading", { name: "Recent payment reviews" }).waitFor();
    await adminPage.getByText("refunded payment", { exact: true }).waitFor();
    await adminPage.getByText(order.reference, { exact: true }).waitFor();
    assert.equal((await admin.request.get(`${origin}/api/proxies/${order.id}/credentials`)).status(), 404);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${origin}/dashboard/settings`);
      for (const theme of ["dark", "light"]) {
        await page.getByRole("button", { name: `Use ${theme} theme`, exact: true }).click();
        await page.locator(`html[data-theme="${theme}"]`).waitFor();
        for (const [path, rendered] of [
          ["/dashboard/payments", () => page.getByText("Sandbox", { exact: true })],
          [`/dashboard/buy/checkout?${selection}&quoted=2240`, () => page.getByTestId("checkout-selling-total")],
          ["/pricing", () => page.getByRole("tablist")],
        ]) {
          await page.goto(origin + path);
          await rendered().waitFor();
          await page.locator(`html[data-theme="${theme}"]`).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path);
        }
        await page.goto(`${origin}/dashboard/settings`);
      }
    }
    await adminPage.setViewportSize({ width: 390, height: 900 });
    assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Admin tables must scroll inside the page.");

    assert.equal(await database.payment.count(), 1);
    assert.equal(await database.orderFulfillment.count(), 1);
    assert.equal(await database.proxyCredential.count(), 1);
  } finally {
    try {
      await browser?.close();
      if (app) { app.child.kill(); await app.finished; }
      if (fixtures) await close(fixtures.server);
      await database?.$disconnect();
      if (created) await control.$executeRawUnsafe(`DROP DATABASE "${isolatedName}"`);
    } finally { await control.$disconnect(); }
  }
});
