import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { datacenterCountriesResponse } from "./fixtures/catproxies-datacenter-countries.mjs";

const loadModule = createRequire(import.meta.url);
const apiKey = `cp_${"a".repeat(64)}`;
const privateAccount = "private-account@example.test";
const privateDetail = "private-supplier-detail";
const datacenter = {
  id: "private-datacenter-id", proxyType: "DatacenterP", title: "Private Datacenter title",
  bandwidth: 1000, ips: 1000, speed: null, days: 30, price: 37, hidden: false,
};
const ipv6 = {
  id: "private-ipv6-id", proxyType: "Ipv6p", title: "Private IPv6 title",
  bandwidth: null, ips: null, speed: 60, days: 7, price: 20, hidden: false,
};

function account() {
  return Response.json({
    type: "response", message: "success",
    payload: {
      email: privateAccount, displayName: privateDetail, country: "Germany", balance: 76543.21,
      currency: "USD", pricing: "retail", totalOrders: 12, activeOrders: 3, rateLimits: { requestsPerHour: 1000 },
    },
  });
}

function countries() {
  return Response.json({
    ...datacenterCountriesResponse,
    payload: [...datacenterCountriesResponse.payload, { code: "JP", name: "Japan", available: 987654 }],
  });
}

function packagesResponse(packages, params) {
  const page = Number(params.get("page"));
  const pageSize = Number(params.get("pageSize"));
  const pages = Math.ceil(packages.length / pageSize);
  return Response.json({
    type: "response", message: "Success",
    payload: { packages: packages.slice((page - 1) * pageSize, page * pageSize) },
    pagination: { page, pageSize, Total: packages.length, Pages: pages },
  });
}

function setup(context, {
  datacenterPackages, ipv6Packages = [ipv6], getAccount = account, getCountries = countries,
  vatPercent = "21", sellingPricePolicy = "listed-price-provisional",
}) {
  for (const [name, value] of Object.entries({
    CATPROXIES_API_KEY: apiKey, CATPROXIES_REQUEST_TIMEOUT_MS: "10000", PROXY_MARKUP_PERCENT: "12",
    CATPROXIES_SELLING_PRICE_POLICY: sellingPricePolicy,
    CATPROXIES_PURCHASE_VAT_PERCENT: vatPercent,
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
    if (url.pathname === "/api/v1/user/account") return getAccount();
    if (url.pathname === "/api/v1/user/packages/datacenterp-countries") return getCountries();
    assert.equal(url.pathname, "/api/v1/user/packages");
    const proxyType = url.searchParams.get("proxyType");
    assert.ok(proxyType === "DatacenterP" || proxyType === "Ipv6p");
    return packagesResponse(proxyType === "DatacenterP" ? datacenterPackages : ipv6Packages, url.searchParams);
  });

  const { verifySupplierIntegration } = loadModule("../scripts/supplier-verification.ts");
  assert.deepEqual(requests, []);
  return { verifySupplierIntegration, requests };
}

function sanitizedSummary(lines) {
  const summary = lines.join("\n");
  for (const value of [
    apiKey, privateAccount, privateDetail,
    datacenter.id, ipv6.id, "Brazil", "Japan", "987654", "76543.21",
  ]) {
    assert.equal(summary.includes(value), false);
  }
  return summary;
}

test("the verifier reads every page and reports aggregate counts and pricing results", async (context) => {
  const datacenterPackages = Array.from({ length: 101 }, (_, index) => ({
    ...datacenter, id: `private-datacenter-id-${index}`, bandwidth: 1000 + index,
  }));
  datacenterPackages[1].hidden = true;
  datacenterPackages[2].price = 5;
  const { verifySupplierIntegration, requests } = setup(context, { datacenterPackages });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, true);
  assert.match(summary, /Account \/account: PASS \(authenticated\)/);
  assert.match(summary, /DatacenterP \/packages: PASS \(101 packages, 1 hidden, 100 mapped, 0 mapping failures/);
  assert.match(summary, /Ipv6p \/packages: PASS \(1 packages/);
  assert.match(summary, /Datacenter countries \/packages\/datacenterp-countries: PASS \(7 allowed, 7 with stock\)/);
  assert.match(summary, /0 duplicate supplier IDs.*stable under input reordering/);
  assert.match(summary, /Pricing: 100 matched, 1 below \$10, 0 mismatches/);
  assert.match(summary, /Selling price policy: listed-price-provisional .* then 12% markup/);
  assert.match(summary, /Actual supplier acquisition cost: UNCONFIRMED \| VAT: configured but not used in provisional selling prices \| additional supplier charges: UNCONFIRMED/);
  assert.match(summary, /no candidates observed \| confirmed representation: title Unlimited with numeric zero bandwidth/);
  assert.match(summary, /DatacenterP package metadata \(101 packages\)\n  positive number \(101\)/);
  assert.match(summary, /bandwidth=1100 \| IP quantity=1000 \| speed limit=null \| duration=30 days \| listed price=USD 37/);
  assert.match(summary, /Ipv6p package metadata \(1 packages\)\n  null \(1\)/);
  assert.ok(requests.includes("/api/v1/user/packages?page=3&pageSize=50&proxyType=DatacenterP"));
  assert.equal(requests.length, 6);
});

test("the verifier reports mapping failures, conflicts and labeled Unlimited bandwidth observations", async (context) => {
  const { verifySupplierIntegration } = setup(context, { datacenterPackages: [
    datacenter,
    { ...datacenter, id: "private-conflicting-id" },
    { ...datacenter, id: "private-unlimited-id", title: "Datacenter Unlimited", bandwidth: 0 },
    { ...datacenter, id: "private-invalid-term-id", bandwidth: 250, days: 0 },
  ] });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, false);
  assert.match(summary, /4 packages, 0 hidden, 3 mapped, 1 mapping failures/);
  assert.match(summary, /0 duplicate supplier IDs.*conflicting internal offer IDs/);
  assert.match(summary, /unsupported fields\/configurations: days 1/);
  assert.match(summary, /Datacenter Unlimited: PASS \(1 packages use title Unlimited with numeric zero bandwidth\)/);
  assert.equal(summary.includes("private-conflicting-id"), false);
});

test("the verifier recognizes the confirmed Datacenter Unlimited and zero-speed IPv6 package formats", async (context) => {
  const days = [1, 7, 30];
  const bandwidths = [250, 1000, 5000];
  const datacenterPackages = [
    ...Array.from({ length: 69 }, (_, index) => ({
      ...datacenter,
      id: `private-metered-${index}`,
      title: `Datacenter ${days[index % days.length]} days`,
      bandwidth: bandwidths[index % bandwidths.length],
      ips: 1000 + index,
      speed: 0,
      days: days[index % days.length],
    })),
    ...Array.from({ length: 18 }, (_, index) => ({
      ...datacenter,
      id: `private-unlimited-${index}`,
      title: `Datacenter Unlimited ${days[index % days.length]} days`,
      bandwidth: 0,
      ips: 2000 + index,
      speed: 0,
      days: days[index % days.length],
    })),
  ];
  const ipv6Packages = Array.from({ length: 7 }, (_, index) => ({
    ...ipv6,
    id: `private-ipv6-traffic-${index}`,
    title: `IPv6 ${index + 1} GB`,
    bandwidth: (index + 1) * 100,
    speed: 0,
    days: 30,
  }));
  const { verifySupplierIntegration } = setup(context, { datacenterPackages, ipv6Packages });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);
  for (const { id } of [...datacenterPackages, ...ipv6Packages]) assert.equal(summary.includes(id), false);

  assert.equal(ok, true);
  assert.match(summary, /DatacenterP \/packages: PASS \(87 packages, 0 hidden, 87 mapped, 0 mapping failures/);
  assert.match(summary, /Ipv6p \/packages: PASS \(7 packages, 0 hidden, 7 mapped, 0 mapping failures/);
  assert.match(summary, /Datacenter Unlimited: PASS \(18 packages use title Unlimited with numeric zero bandwidth\)/);
  assert.match(summary, /speed limit=0 \(no cap\)/);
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
  assert.match(summary, /DatacenterP \/packages: FAIL \(invalid_response, field bandwidth \(text marker for unlimited\)\)/);
  assert.match(summary, /Ipv6p \/packages: PASS/);
  assert.match(summary, /Datacenter countries \/packages\/datacenterp-countries: FAIL \(supplier_error, HTTP 502\)/);
  assert.match(summary, /Datacenter Unlimited: FAIL \(1 contradictory candidates\) \| expected title Unlimited with numeric zero bandwidth/);
  assert.match(summary, /DatacenterP package metadata unavailable/);
});

test("allows provisional live pricing while VAT and actual supplier costs are unconfirmed", async (context) => {
  const { verifySupplierIntegration } = setup(context, { datacenterPackages: [datacenter], vatPercent: "" });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, true);
  assert.ok(summary.includes("Account /account: PASS"));
  assert.ok(summary.includes("DatacenterP /packages: PASS"));
  assert.ok(summary.includes("Pricing: 2 matched, 0 below $10, 0 mismatches"));
  assert.ok(summary.includes("Actual supplier acquisition cost: UNCONFIRMED | VAT: unconfirmed"));
  assert.ok(summary.includes("keep real payments and supplier purchases disabled until confirmed"));
});

test("blocks live mapping unless the provisional listed-price policy is explicitly selected", async (context) => {
  const { verifySupplierIntegration } = setup(context, { datacenterPackages: [datacenter], sellingPricePolicy: "" });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, false);
  assert.match(summary, /Selling price policy: BLOCKED \(set CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional\)/);
  assert.match(summary, /mapping blocked: selling price policy not configured/);
  assert.match(summary, /Pricing: BLOCKED \(configure the listed-price policy\)/);
});

test("reports sanitized package details by product and bandwidth representation without pricing configuration", async (context) => {
  const zeroBandwidthId = "private-zero-bandwidth-id";
  const otherPackageId = "f28d669c-6ea3-4941-a2b1-3aad7bddbd57";
  const { verifySupplierIntegration } = setup(context, {
    datacenterPackages: [datacenter, {
      ...datacenter, id: zeroBandwidthId, bandwidth: 0, price: 29.95,
      title: `Datacenter Unlimited\u001b\n${apiKey} ${privateAccount} ${zeroBandwidthId} ${otherPackageId}`,
    }],
    ipv6Packages: [
      { ...ipv6, title: "IPv6 Unlimited 60 Mbps", bandwidth: "0" },
      { ...ipv6, id: otherPackageId, title: "IPv6 Hidden Unlimited", hidden: true },
      { ...ipv6, id: "private-unexpected-bandwidth-id", title: "IPv6 Unexpected Bandwidth", bandwidth: privateDetail },
    ],
    vatPercent: "",
  });
  const { ok, lines } = await verifySupplierIntegration();
  const summary = sanitizedSummary(lines);

  assert.equal(ok, false);
  assert.match(summary, /DatacenterP package metadata \(2 packages\)\n  numeric zero \(1\)\n    "Datacenter Unlimited \[redacted\] \[redacted\] \[redacted\] \[redacted\]" \| bandwidth=0 \| IP quantity=1000 \| speed limit=null \| duration=30 days \| listed price=USD 29\.95/);
  assert.match(summary, /Ipv6p package metadata \(3 packages\)\n  null \(1\)\n    "IPv6 Hidden Unlimited" \| bandwidth=null .* \| hidden/);
  assert.match(summary, /  string zero \(1\)\n    "IPv6 Unlimited 60 Mbps" \| bandwidth="0" \| IP quantity=null \| speed limit=60 Mbps \| duration=7 days \| listed price=USD 20/);
  assert.match(summary, /  other text \(1\)\n    "IPv6 Unexpected Bandwidth" \| bandwidth=\(omitted\)/);
  for (const value of [zeroBandwidthId, otherPackageId, "private-unexpected-bandwidth-id", "\u001b"]) {
    assert.equal(summary.includes(value), false);
  }
});
