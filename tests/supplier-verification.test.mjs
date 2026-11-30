import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const loadModule = createRequire(import.meta.url);
const apiKey = `cp_${"a".repeat(64)}`;
const privateAccount = "private-account-id";
const privateDetail = "private-supplier-detail";
const datacenter = {
  packageId: "private-datacenter-id", proxyType: "DatacenterP", title: "Private Datacenter title",
  bandwidth: "1000", ips: 1000, speed: null, days: 30, resellerPrice: 37, hidden: false,
};
const ipv6 = {
  packageId: "private-ipv6-id", proxyType: "Ipv6p", title: "Private IPv6 title",
  bandwidth: "0", ips: null, speed: 60, days: 7, resellerPrice: 20, hidden: false,
};

function account() {
  return Response.json({
    accountId: privateAccount,
    rateLimits: { requestsPerHour: 1000, requestsRemaining: 998, requestsUsed: 2, resetAt: "2026-11-30T00:00:00.000Z" },
  });
}

function countries() {
  return Response.json({
    type: "response", message: "Success",
    payload: { countries: [{ code: "US", name: "United States", available: 987654 }], allowedCountryCodes: ["US", "CA"] },
  });
}

function store(packages, params) {
  const page = Number(params.get("page"));
  const pageSize = Number(params.get("pageSize"));
  const totalPages = Math.ceil(packages.length / pageSize);
  return Response.json({
    type: "response", message: "Success",
    payload: { products: packages.slice((page - 1) * pageSize, page * pageSize), totalProducts: packages.length },
    pagination: { page, pageSize, totalPages, hasMore: page < totalPages },
  });
}

function setup(context, { datacenterPackages, ipv6Packages = [ipv6], getAccount = account, getCountries = countries }) {
  for (const [name, value] of Object.entries({
    CATPROXIES_API_KEY: apiKey, CATPROXIES_REQUEST_TIMEOUT_MS: "10000", PROXY_MARKUP_PERCENT: "12",
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const requests = [];
  context.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://catproxies.com");
    assert.equal(options.method, "GET");
    assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${apiKey}`);
    requests.push(url.pathname + url.search);
    if (url.pathname === "/api/v1/public/account") return getAccount();
    if (url.pathname === "/api/v1/public/datacenterp-countries") return getCountries();
    assert.equal(url.pathname, "/api/v1/public/store");
    const proxyType = url.searchParams.get("proxyType");
    assert.ok(proxyType === "DatacenterP" || proxyType === "Ipv6p");
    return store(proxyType === "DatacenterP" ? datacenterPackages : ipv6Packages, url.searchParams);
  });

  const { verifySupplierIntegration } = loadModule("../scripts/supplier-verification.ts");
  assert.deepEqual(requests, []);
  return { verifySupplierIntegration, requests };
}

function sanitizedSummary(lines) {
  const summary = lines.join("\n");
  for (const value of [
    apiKey, privateAccount, privateDetail, datacenter.title, ipv6.title,
    datacenter.packageId, ipv6.packageId, "987654", "resellerPrice",
  ]) {
    assert.equal(summary.includes(value), false);
  }
  return summary;
}

test("the verifier reads every page and reports aggregate counts and pricing results", async (context) => {
  const datacenterPackages = Array.from({ length: 101 }, (_, index) => ({
    ...datacenter, packageId: `private-datacenter-id-${index}`, bandwidth: String(1000 + index),
  }));
  datacenterPackages[1].hidden = true;
  datacenterPackages[2].resellerPrice = 5;
  const { verifySupplierIntegration, requests } = setup(context, { datacenterPackages });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, true);
  assert.match(summary, /Account \/account: PASS \(authenticated\)/);
  assert.match(summary, /DatacenterP \/store: PASS \(101 packages, 1 hidden, 100 mapped, 0 mapping failures/);
  assert.match(summary, /Ipv6p \/store: PASS \(1 packages/);
  assert.match(summary, /Datacenter countries: PASS \(2 allowed, 1 with stock\)/);
  assert.match(summary, /0 duplicate supplier IDs.*stable under input reordering/);
  assert.match(summary, /Pricing: 100 matched, 1 below minimum, 0 mismatches/);
  assert.match(summary, /no labeled candidates \| encoding unconfirmed/);
  assert.ok(requests.includes("/api/v1/public/store?page=2&pageSize=100&proxyType=DatacenterP"));
  assert.equal(requests.length, 5);
});

test("the verifier reports mapping failures, conflicts and labeled Unlimited bandwidth observations", async (context) => {
  const { verifySupplierIntegration } = setup(context, { datacenterPackages: [
    datacenter,
    { ...datacenter, packageId: "private-conflicting-id" },
    { ...datacenter, title: `Datacenter Unlimited ${privateDetail}`, bandwidth: "0" },
    { ...datacenter, packageId: "private-hidden-unknown-id", bandwidth: 250, hidden: undefined },
  ] });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, false);
  assert.match(summary, /4 packages, 0 hidden, 2 mapped, 2 mapping failures/);
  assert.match(summary, /1 duplicate supplier IDs.*conflicting internal offer IDs/);
  assert.match(summary, /unsupported fields\/configurations: Datacenter zero bandwidth 1, hidden 1/);
  assert.match(summary, /title-based candidates \(string zero 1\) \| encoding requires confirmation/);
  assert.equal(summary.includes("private-conflicting-id"), false);
});

test("the verifier sanitizes endpoint failures while identifying an unsupported bandwidth field", async (context) => {
  const { verifySupplierIntegration } = setup(context, {
    datacenterPackages: [{ ...datacenter, title: `Datacenter Unlimited ${privateDetail}`, bandwidth: "unlimited" }],
    getAccount: () => Response.json({ message: `${apiKey} ${privateAccount}` }, { status: 401 }),
    getCountries: () => new Response(privateDetail, { status: 502 }),
  });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, false);
  assert.match(summary, /Account \/account: FAIL \(authentication, HTTP 401\)/);
  assert.match(summary, /DatacenterP \/store: FAIL \(invalid_response, field bandwidth \(text marker for unlimited\)\)/);
  assert.match(summary, /Ipv6p \/store: PASS/);
  assert.match(summary, /Datacenter countries: FAIL \(supplier_error, HTTP 502\)/);
  assert.match(summary, /title-based candidates \(text marker for unlimited 1\) \| encoding requires confirmation/);
});
