import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const sourcePath = loadModule.resolve("../app/lib/catalog/catalog-source.server.ts");

function configureSource(context, value, mode = "testing") {
  const previous = process.env.UNIPROXY_CATALOG_SOURCE;
  const previousMarkup = process.env.PROXY_MARKUP_PERCENT;
  const previousMode = process.env.UNIPROXY_CUSTOMER_MODE;
  if (value === undefined) delete process.env.UNIPROXY_CATALOG_SOURCE;
  else process.env.UNIPROXY_CATALOG_SOURCE = value;
  delete process.env.PROXY_MARKUP_PERCENT;
  process.env.UNIPROXY_CUSTOMER_MODE = mode;
  context.after(() => {
    if (previous === undefined) delete process.env.UNIPROXY_CATALOG_SOURCE;
    else process.env.UNIPROXY_CATALOG_SOURCE = previous;
    if (previousMarkup === undefined) delete process.env.PROXY_MARKUP_PERCENT;
    else process.env.PROXY_MARKUP_PERCENT = previousMarkup;
    if (previousMode === undefined) delete process.env.UNIPROXY_CUSTOMER_MODE;
    else process.env.UNIPROXY_CUSTOMER_MODE = previousMode;
  });
  delete loadModule.cache[sourcePath];
  context.after(() => { delete loadModule.cache[sourcePath]; });
  return loadModule(sourcePath);
}

test("testing mode can use either catalog", (context) => {
  const { readCatalogSource } = configureSource(context, undefined);
  assert.equal(readCatalogSource(), "temporary");
  process.env.UNIPROXY_CATALOG_SOURCE = "catproxies";
  assert.equal(readCatalogSource(), "catproxies");
});

test("normal customer mode uses the supplier catalog even with old preview settings", (context) => {
  const { readCatalogSource } = configureSource(context, "temporary", "preview");
  assert.equal(readCatalogSource(), "catproxies");
  delete process.env.UNIPROXY_CUSTOMER_MODE;
  assert.equal(readCatalogSource(), "catproxies");
});

test("keeps the temporary source independent of the supplier when it is selected", async (context) => {
  const connection = context.mock.method(loadModule("next/server"), "connection", async () => {});
  const { getStorefrontCatalog } = configureSource(context, undefined);
  const supplierRequest = context.mock.method(globalThis, "fetch", async () => {
    throw new Error("temporary mode must not request the supplier");
  });
  const catalog = await getStorefrontCatalog();

  assert.equal(catalog.source, "temporary");
  assert.ok(catalog.products.length > 0);
  assert.ok(catalog.homepageProducts.length > 0);
  assert.equal(connection.mock.callCount(), 1);
  assert.equal(supplierRequest.mock.callCount(), 0);
});

test("rejects unknown catalog source settings instead of falling back", (context) => {
  const { readCatalogSource } = configureSource(context, "unexpected");
  assert.throws(readCatalogSource, /UNIPROXY_CATALOG_SOURCE must be either temporary or catproxies/);
});
