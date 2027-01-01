import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import * as prismaModule from "../app/generated/prisma/client.ts";

const { PrismaClient } = prismaModule.default ?? prismaModule;

async function getLoopbackPort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("built preview serves isolated customer and admin dashboards", { timeout: 30_000 }, async (t) => {
  const connectionString = process.env.ORDER_TEST_DATABASE_URL;
  assert.ok(connectionString, "Set ORDER_TEST_DATABASE_URL to the isolated order test database");
  const databaseUrl = new URL(connectionString);
  assert.equal(databaseUrl.hostname, "127.0.0.1");
  assert.equal(databaseUrl.port, "5433");
  assert.equal(databaseUrl.pathname, "/uniproxy_order_test");

  const database = new PrismaClient({ adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }) });
  const users = [];
  let child;
  let closed;
  try {
    async function createSession(role) {
      const user = await database.user.create({
        data: { email: `${randomUUID()}@example.test`, passwordHash: "disabled-test-login", role },
      });
      users.push(user.id);
      const token = randomBytes(32).toString("hex");
      await database.session.create({ data: {
        userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 60_000),
      } });
      return { user, headers: { Cookie: `__Host-uniproxy_session=${token}` } };
    }

    const owner = await createSession("CUSTOMER");
    const other = await createSession("CUSTOMER");
    const admin = await createSession("ADMIN");
    const order = await database.order.create({ data: {
      reference: `UP-${randomUUID().replaceAll("-", "")}`, customerId: owner.user.id,
      productType: "IPV6", packageId: "100", packageName: "Preview smoke test", configuration: {},
      durationDays: 30, bandwidthGb: 100, countryAllocation: {}, addOns: [], catalogBasePriceCents: 2000,
      markupPercent: 12, sellingPriceCents: 2240, idempotencyKey: randomUUID(), requestFingerprint: "a".repeat(64),
    } });

    const port = await getLoopbackPort();
    child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
      stdio: "ignore", windowsHide: true,
      env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: connectionString,
        NOWPAYMENTS_ENABLED: "false", NOWPAYMENTS_ENVIRONMENT: "sandbox", UNIPROXY_SANDBOX_CHECKOUT_ENABLED: "false",
        UNIPROXY_CUSTOMER_MODE: "testing", UNIPROXY_CATALOG_SOURCE: "temporary", CATPROXIES_API_KEY: "" },
    });
    closed = new Promise((resolve) => child.once("close", resolve));
    let startupError;
    child.on("error", (error) => { startupError = error; });
    const request = (path, options = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
      redirect: "manual", signal: AbortSignal.any([t.signal, AbortSignal.timeout(5000)]), ...options,
    });

    let ready;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (startupError || child.exitCode !== null) throw new Error("The local Next.js preview could not start. Build it before this test.");
      ready = await request("/api/health/ready").catch(() => null);
      if (ready?.ok) break;
      await ready?.body?.cancel();
      await delay(200, undefined, { signal: t.signal });
    }
    assert.equal(ready?.status, 200);
    assert.equal(ready.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ready.json(), { status: "ready" });

    const receipt = `/dashboard/orders/${order.id}`;
    const receiptOwner = await request(receipt, { headers: owner.headers });
    assert.equal(receiptOwner.status, 200);
    assert.match(await receiptOwner.text(), new RegExp(order.reference));
    const receiptOther = await request(receipt, { headers: other.headers });
    assert.doesNotMatch(await receiptOther.text(), new RegExp(order.reference));

    assert.match(await (await request("/dashboard/proxies", { headers: owner.headers })).text(), /No proxy plans yet/);
    assert.match(await (await request("/admin", { headers: admin.headers })).text(), /Recent fulfillment jobs/);
    assert.doesNotMatch(await (await request("/admin", { headers: owner.headers })).text(), /Recent fulfillment jobs/);
    const credential = await request(`/api/proxies/${order.id}/credentials`, { headers: owner.headers });
    assert.equal(credential.status, 404);
    assert.match(credential.headers.get("cache-control"), /no-store/);
    const callback = await request("/api/payments/nowpayments/sandbox/ipn", { method: "POST", body: "{}" });
    assert.equal(callback.status, 503);
    const productionCallback = await request("/api/payments/nowpayments/production/ipn", { method: "POST", body: "{}" });
    assert.equal(productionCallback.status, 503);
    assert.deepEqual(await productionCallback.json(), { error: "Callback unavailable" });
    await callback.body?.cancel();
  } finally {
    if (child && closed) {
      child.kill();
      await closed;
    }
    try {
      await database.$transaction([
        database.session.deleteMany({ where: { userId: { in: users } } }),
        database.order.deleteMany({ where: { customerId: { in: users } } }),
        database.user.deleteMany({ where: { id: { in: users } } }),
      ]);
    } finally {
      await database.$disconnect();
    }
  }
});
