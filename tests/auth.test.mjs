import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const { isNewPassword, isPasswordInput } = loadModule("../app/lib/auth/credentials.ts");
const { destination } = loadModule("../app/lib/auth/destination.ts");
const { accountHref } = loadModule("../app/lib/catalog/checkout-params.ts");
const checkout = "?product=datacenter&plan=datacenter&offer=30.1000.1000&extra=priority%3A1&extra=concurrency%3A1";

test("the shared password rules preserve login and registration length limits", () => {
  for (const [password, loginAllowed, registrationAllowed] of [
    [null, false, false], [12345678, false, false], ["", false, false],
    ["x", true, false], ["x".repeat(7), true, false], ["x".repeat(8), true, true],
    ["x".repeat(128), true, true], ["x".repeat(129), false, false],
  ]) {
    assert.equal(isPasswordInput(password), loginAllowed);
    assert.equal(isNewPassword(password), registrationAllowed);
  }
});

test("password validation keeps the existing UTF-16 length for Unicode input", () => {
  assert.equal(isNewPassword("🔒".repeat(3)), false);
  assert.equal(isNewPassword("🔒".repeat(4)), true);
  assert.equal(isNewPassword("🔒".repeat(64)), true);
  assert.equal(isPasswordInput("🔒".repeat(65)), false);
  assert.equal(isNewPassword("🔒".repeat(65)), false);
});

test("preserves checkout selections through account links and authentication", () => {
  const query = new URLSearchParams(`${checkout}&utm_source=pricing&sellingPriceCents=1`);
  assert.equal(accountHref("/register", query), `/register${checkout}`);
  assert.equal(accountHref("/login", query), `/login${checkout}`);
  assert.equal(accountHref("/forgot-password", query), `/forgot-password${checkout}`);
  assert.equal(destination(`?${query}`, "CUSTOMER"), `/checkout-preview${checkout}`);
  assert.equal(destination(checkout, "ADMIN"), `/checkout-preview${checkout}`);

  const ipv6 = "?product=ipv6&plan=speed&offer=60.7";
  assert.equal(destination(ipv6, "CUSTOMER"), `/checkout-preview${ipv6}`);
  const withLocation = "?product=isp&plan=standard&offer=30.10&country=us&city=new-york&carrier=AT%26T&extra=carrier%3A1";
  assert.equal(destination(withLocation, "CUSTOMER"), `/checkout-preview${withLocation}`);
  const unavailable = "?product=ipv6&plan=traffic&offer=stale-package";
  assert.equal(destination(unavailable, "CUSTOMER"), `/checkout-preview${unavailable}`);
});

test("rejects malformed checkout parameters", () => {
  for (const search of [
    "?product=datacenter&plan=datacenter", "?product=ipv6&plan=&offer=100",
    `${checkout}&product=ipv6`, `${checkout}&plan=speed`, `${checkout}&offer=100`,
    `${checkout}&country=us&country=de`, `${checkout}&city=%2Fnew-york`,
    `${checkout}&extra=priority%3A1`, `${checkout}&extra=other%3A0`,
    `${checkout}&extra=other%3A9007199254740992`, checkout.replace("30.1000.1000", "%2Fother"),
    `?${"x".repeat(4096)}`,
  ]) {
    assert.equal(destination(search, "CUSTOMER"), "/dashboard", search.slice(0, 130));
  }
  assert.equal(accountHref("/login", new URLSearchParams(`${checkout}&offer=100`)), "/login");
});

test("uses internal, role-appropriate destinations", () => {
  assert.equal(destination(undefined, "CUSTOMER"), "/dashboard");
  assert.equal(destination("", "ADMIN"), "/admin");
  assert.equal(destination("?next=%2Fdashboard", "ADMIN"), "/dashboard");
  assert.equal(destination("?next=%2Fadmin", "ADMIN"), "/admin");
  assert.equal(destination("?next=%2Fadmin", "CUSTOMER"), "/dashboard");

  for (const target of ["https://example.com", "//example.com", "/\\example.com", "javascript:void(0)", "/dashboard?next=//example.com"]) {
    const next = new URLSearchParams({ next: target });
    assert.equal(destination(`?${next}`, "ADMIN"), "/admin");
    assert.equal(destination(`${checkout}&${next}`, "CUSTOMER"), "/dashboard");
  }
  assert.equal(destination("?next=%2Fdashboard&next=%2Fadmin", "ADMIN"), "/admin");
  assert.equal(destination(`https://example.com/${checkout}`, "CUSTOMER"), "/dashboard");
});

function stubModule(context, path, exports) {
  const filename = loadModule.resolve(path);
  const previous = loadModule.cache[filename];
  loadModule.cache[filename] = { id: filename, filename, loaded: true, exports };
  context.after(() => {
    if (previous) loadModule.cache[filename] = previous;
    else delete loadModule.cache[filename];
  });
}

test("login and registration establish sessions when the catalog cannot load", async (context) => {
  const configuredMarkup = process.env.PROXY_MARKUP_PERCENT;
  process.env.PROXY_MARKUP_PERCENT = "invalid-test-markup";
  context.after(() => {
    if (configuredMarkup === undefined) delete process.env.PROXY_MARKUP_PERCENT;
    else process.env.PROXY_MARKUP_PERCENT = configuredMarkup;
  });
  assert.throws(() => loadModule("../app/lib/catalog/checkout-context.server.ts"), /PROXY_MARKUP_PERCENT must be a number/);

  const password = "test-password";
  const { hashPassword } = loadModule("../app/lib/auth/password.ts");
  const existingUser = { id: "existing-customer", role: "CUSTOMER", passwordHash: await hashPassword(password) };
  const sessions = [];
  stubModule(context, "../app/lib/db.server.ts", {
    getDatabase: () => ({ user: { findUnique: async () => existingUser } }),
  });
  stubModule(context, "../app/lib/auth/rate-limit.server.ts", { allowAuthenticationAttempt: async () => true });
  stubModule(context, "../app/lib/auth/session.server.ts", {
    async startSession(identify) {
      const user = await identify({
        $queryRaw: async () => [existingUser],
        user: { create: async ({ data }) => ({ id: "new-customer", role: data.role }) },
      });
      sessions.push(user);
      return user;
    },
  });

  const { authenticate } = loadModule("../app/lib/auth/actions.ts");
  const input = { email: "customer@example.test", password, checkoutSearch: checkout };
  assert.deepEqual(await authenticate("login", input), { ok: true, href: `/checkout-preview${checkout}` });
  assert.deepEqual(await authenticate("register", input), { ok: true, href: `/checkout-preview${checkout}` });
  assert.deepEqual(sessions, [
    { id: "existing-customer", role: "CUSTOMER" },
    { id: "new-customer", role: "CUSTOMER" },
  ]);
});

test("authentication rate limits accept one client IP from an authenticated proxy", async (context) => {
  const proxyKey = "a".repeat(64);
  for (const [name, value] of Object.entries({ AUTH_CLIENT_IP_HEADER: "x-real-ip", AUTH_TRUSTED_PROXY_KEY: proxyKey })) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  let requestHeaders;
  const hits = [];
  const sharedBucket = createHash("sha256").update("source:shared").digest("hex");
  stubModule(context, "next/headers", { headers: async () => requestHeaders });
  stubModule(context, "../app/lib/db.server.ts", {
    getDatabase: () => ({
      async $queryRaw(_query, key, cappedAttempts) {
        hits.push({ key, cappedAttempts });
        return [{ attempts: key === sharedBucket ? cappedAttempts : 1 }];
      },
    }),
  });
  const path = "../app/lib/auth/rate-limit.server.ts";
  context.after(() => { delete loadModule.cache[loadModule.resolve(path)]; });
  const { allowAuthenticationAttempt } = loadModule(path);
  const email = "customer@example.test";

  delete process.env.AUTH_TRUSTED_PROXY_KEY;
  requestHeaders = new Headers({ "x-real-ip": "203.0.113.1", "x-uniproxy-proxy-key": proxyKey });
  assert.equal(await allowAuthenticationAttempt("login", email), false);
  assert.deepEqual(hits.splice(0), [{ key: sharedBucket, cappedAttempts: 121 }]);
  process.env.AUTH_TRUSTED_PROXY_KEY = proxyKey;

  for (const [ip, sentKey] of [
    ["203.0.113.1", undefined],
    ["203.0.113.2", "b".repeat(64)],
    ["203.0.113.3, 203.0.113.4", proxyKey],
    ["fe80::1%scope", proxyKey],
  ]) {
    requestHeaders = new Headers({ "x-real-ip": ip, "x-forwarded-for": "198.51.100.1" });
    if (sentKey) requestHeaders.set("x-uniproxy-proxy-key", sentKey);
    assert.equal(await allowAuthenticationAttempt("login", email), false);
    assert.deepEqual(hits.splice(0), [{ key: sharedBucket, cappedAttempts: 121 }]);
  }

  for (const ip of ["2001:DB8::1", "2001:0db8:0:0:0:0:0:1"]) {
    requestHeaders = new Headers({ "x-real-ip": ip, "x-uniproxy-proxy-key": proxyKey });
    assert.equal(await allowAuthenticationAttempt("login", email), true);
    assert.deepEqual(hits.splice(0), [
      { key: createHash("sha256").update("source:2001:db8::1").digest("hex"), cappedAttempts: 31 },
      { key: createHash("sha256").update(`account:login:${email}`).digest("hex"), cappedAttempts: 9 },
    ]);
  }
});

test("session lookup and logout hide database errors and keep failed revocation retryable", async (context) => {
  const token = "a".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const databaseError = new Error("database error with sensitive connection details");
  const cookieWrites = [];
  let lookup;
  let databaseAvailable = false;
  stubModule(context, "next/headers", {
    cookies: async () => ({
      get: () => ({ value: token }),
      set: (...args) => cookieWrites.push(args),
    }),
  });
  stubModule(context, "next/server", { connection: async () => {} });
  stubModule(context, "../app/lib/db.server.ts", {
    getDatabase: () => ({
      session: {
        async findFirst(query) {
          lookup = query;
          throw databaseError;
        },
        async deleteMany({ where }) {
          assert.deepEqual(where, { tokenHash });
          if (!databaseAvailable) throw databaseError;
        },
      },
    }),
  });
  const path = "../app/lib/auth/session.server.ts";
  context.after(() => { delete loadModule.cache[loadModule.resolve(path)]; });
  const { endSession, getCurrentUser } = loadModule(path);
  await assert.rejects(getCurrentUser(), { message: "Account information is temporarily unavailable. Try again shortly." });
  assert.equal(lookup.where.tokenHash, tokenHash);
  await assert.rejects(endSession(), { message: "Could not log out. Try again shortly." });
  assert.deepEqual(cookieWrites, []);

  databaseAvailable = true;
  await endSession();
  assert.equal(cookieWrites.length, 1);
  const [[, value, options]] = cookieWrites;
  assert.equal(value, "");
  assert.equal(options.maxAge, 0);
  assert.equal(options.httpOnly, true);
});

test("test checkout requires testing mode and refuses an account switch", async (context) => {
  const previousMode = process.env.UNIPROXY_CUSTOMER_MODE;
  context.after(() => {
    if (previousMode === undefined) delete process.env.UNIPROXY_CUSTOMER_MODE;
    else process.env.UNIPROXY_CUSTOMER_MODE = previousMode;
  });
  const owner = { id: randomUUID(), role: "CUSTOMER" };
  const other = { id: randomUUID(), role: "CUSTOMER" };
  const receipt = randomUUID();
  let currentUser = other;
  let databaseReads = 0;
  const form = new FormData();
  form.set("selection", "product=ipv6&plan=traffic&offer=100");
  form.set("idempotencyKey", randomUUID());
  const { readOrderRequest } = loadModule("../app/lib/orders/order-request.ts");
  const submission = readOrderRequest(form);

  stubModule(context, "../app/lib/auth/authorization.server.ts", { requireUser: async () => currentUser });
  stubModule(context, "../app/lib/catalog/catalog.server.ts", {});
  stubModule(context, "../app/lib/catalog/catalog-source.server.ts", { readCatalogSource: () => "temporary" });
  stubModule(context, "next/cache", { revalidatePath: () => {} });
  stubModule(context, "../app/lib/db.server.ts", {
    getDatabase: () => {
      databaseReads += 1;
      return { order: {
        async findUnique({ where }) {
          assert.deepEqual(where.customerId_idempotencyKey, { customerId: owner.id, idempotencyKey: submission.idempotencyKey });
          return { id: receipt, requestFingerprint: submission.requestFingerprint, mode: "TEST" };
        },
      } };
    },
  });

  const path = "../app/lib/orders/actions.ts";
  context.after(() => { delete loadModule.cache[loadModule.resolve(path)]; });
  const { createTestOrder } = loadModule(path);
  const checkoutAction = createTestOrder.bind(null, owner.id);
  process.env.UNIPROXY_CUSTOMER_MODE = "preview";
  currentUser = owner;
  assert.equal((await checkoutAction({ error: "" }, form)).error, "Order submission is unavailable.");
  assert.equal(databaseReads, 0);

  process.env.UNIPROXY_CUSTOMER_MODE = "testing";
  currentUser = other;
  assert.match((await checkoutAction({ error: "" }, form)).error, /Your account changed/);
  assert.equal(databaseReads, 0);

  currentUser = owner;
  await assert.rejects(checkoutAction({ error: "" }, form), (error) => {
    assert.match(error.digest, /^NEXT_REDIRECT;/);
    assert.ok(error.digest.includes(`/dashboard/orders/${receipt};`));
    return true;
  });
  assert.equal(databaseReads, 1);
});

test("administrator creation reports a safe error for a database initialization failure", async (context) => {
  for (const [name, value] of Object.entries({
    ADMIN_EMAIL: "admin@example.test", ADMIN_PASSWORD: "test-only-password-value",
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const previousExitCode = process.exitCode;
  context.after(() => { process.exitCode = previousExitCode; });
  const messages = [];
  context.mock.method(console, "error", (...args) => messages.push(args));
  stubModule(context, "dotenv/config", {});
  stubModule(context, "../prisma/client.ts", {
    createDatabaseClient() {
      throw new Error("database error with sensitive connection details");
    },
  });

  const path = "../scripts/create-admin.ts";
  context.after(() => { delete loadModule.cache[loadModule.resolve(path)]; });
  loadModule(path);
  await new Promise(setImmediate);
  assert.deepEqual(messages, [["Could not create the administrator. Check the database connection and migrations."]]);
  assert.equal(process.exitCode, 1);
});
