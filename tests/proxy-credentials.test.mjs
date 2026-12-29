import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);

function stubModule(t, name, exports) {
  const id = loadModule.resolve(name);
  const previous = loadModule.cache[id];
  loadModule.cache[id] = { id, loaded: true, exports };
  t.after(() => {
    if (previous) loadModule.cache[id] = previous;
    else delete loadModule.cache[id];
  });
}

test("the credentials route serves only authorized, same-origin uncached downloads", async (t) => {
  const previousMode = process.env.UNIPROXY_CUSTOMER_MODE;
  t.after(() => {
    if (previousMode === undefined) delete process.env.UNIPROXY_CUSTOMER_MODE;
    else process.env.UNIPROXY_CUSTOMER_MODE = previousMode;
  });
  const orderId = randomUUID();
  let user = null;
  let lookups = 0;
  let unavailable = false;
  const download = { environment: "sandbox", proxy: { host: "proxy.uniproxy.invalid" } };
  const database = {};
  stubModule(t, "../app/lib/auth/authorization.server.ts", { readRequestUser: async () => user });
  stubModule(t, "../app/lib/db.server.ts", { getDatabase: () => database });
  stubModule(t, "../app/lib/fulfillment/proxy-credentials.server.ts", {
    async readCustomerProxyCredential(db, customer, id) {
      lookups++;
      assert.equal(db, database);
      assert.equal(customer, user);
      if (unavailable) throw new Error("private error details");
      return id === orderId ? download : null;
    },
  });
  const path = "../app/api/proxies/[id]/credentials/route.ts";
  t.after(() => { delete loadModule.cache[loadModule.resolve(path)]; });
  const { GET } = loadModule(path);
  const request = (id, site = "same-origin") => GET(new Request(`https://example.test/api/proxies/${id}/credentials`, {
    headers: { "sec-fetch-site": site },
  }), { params: Promise.resolve({ id }) });

  user = { id: randomUUID(), role: "CUSTOMER" };
  process.env.UNIPROXY_CUSTOMER_MODE = "preview";
  assert.equal((await request(orderId)).status, 404);
  assert.equal(lookups, 0);

  process.env.UNIPROXY_CUSTOMER_MODE = "testing";
  user = null;
  assert.equal((await request(orderId)).status, 404);
  user = { id: randomUUID(), role: "ADMIN" };
  assert.equal((await request(orderId)).status, 404);
  user = { id: randomUUID(), role: "CUSTOMER" };
  assert.equal((await request(orderId, "cross-site")).status, 404);
  assert.equal(lookups, 0);
  assert.equal((await request(randomUUID())).status, 404);

  const response = await request(orderId);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /private.*no-store/);
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.match(response.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual(await response.json(), download);

  unavailable = true;
  const failed = await request(orderId);
  assert.equal(failed.status, 503);
  assert.match(failed.headers.get("cache-control"), /no-store/);
  assert.equal(await failed.text(), "Proxy credentials are currently unavailable.");
});
