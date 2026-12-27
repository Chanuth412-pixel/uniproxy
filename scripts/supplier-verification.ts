import { DuplicateCatalogPackageError, markupPercent } from "../app/lib/catalog/catalog.server";
import { meetsMinimum, priceWithMarkup } from "../app/lib/catalog/pricing";
import {
  CatProxiesMappingError, getCatProxiesListedPriceBasisCents, mapCatProxiesCatalog,
  readCatProxiesPurchaseVatBasisPoints, readCatProxiesSellingPricePolicy, type CatProxiesSellingPricePolicy,
} from "../app/lib/supplier/catalog-mapping.server";
import {
  CatProxiesError, CatProxiesPackagesResponseError, describeBandwidth, getAllCatProxiesPackages, getCatProxiesAccount,
  getCatProxiesDatacenterCountries, hasDatacenterUnlimitedTitle, type CatProxiesPackage,
} from "../app/lib/supplier/catproxies.server";

async function checkEndpoint<T>(read: () => Promise<T>) {
  try {
    return { ok: true, value: await read() } as const;
  } catch (error) {
    const code = error instanceof CatProxiesError ? error.code : "unexpected_error";
    const status = error instanceof CatProxiesError && error.status ? `, HTTP ${error.status}` : "";
    const packagesError = error instanceof CatProxiesPackagesResponseError ? error : undefined;
    const shape = packagesError?.bandwidthShape ? ` (${packagesError.bandwidthShape})` : "";
    const field = packagesError ? `, field ${packagesError.field}${shape}` : "";
    const unlimitedBandwidthShape = packagesError?.unlimitedBandwidthShape;
    return { ok: false, label: `FAIL (${code}${status}${field})`, unlimitedBandwidthShape } as const;
  }
}

function count(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function formatCounts(counts: Map<string, number>) {
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([key, quantity]) => `${key} ${quantity}`).join(", ");
}

function formatPackageTitle(title: string, id: string) {
  const sanitized = title
    .replaceAll(id, "[redacted]")
    .replace(/cp_[A-Za-z0-9._~+/-]+=*/g, "[redacted]")
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "[redacted]")
    .replace(/[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[redacted]")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim();
  return JSON.stringify(sanitized);
}

function formatPackageBandwidth(value: unknown, representation: string) {
  switch (representation) {
    case "numeric zero":
    case "positive number":
      return String(value);
    case "string zero":
    case "positive numeric string":
      return JSON.stringify(value);
    case "text marker for unlimited":
      return '"unlimited"';
    case "null":
    case "missing":
      return representation;
    default:
      return "(omitted)";
  }
}

function packageMetadataLines(proxyType: CatProxiesPackage["proxyType"], packages: readonly CatProxiesPackage[] | null) {
  if (packages === null) return [`${proxyType} package metadata unavailable`];

  const groups = new Map<string, string[]>();
  for (const { id, title, bandwidth, ips, speed, days, price, hidden } of packages) {
    const representation = describeBandwidth(bandwidth);
    const rows = groups.get(representation) ?? [];
    const fields = [
      formatPackageTitle(title, id),
      `bandwidth=${formatPackageBandwidth(bandwidth, representation)}`,
      `IP quantity=${ips ?? "null"}`,
      `speed limit=${speed === null ? "null" : speed === 0 ? "0 (no cap)" : `${speed} Mbps`}`,
      `duration=${days} days`,
      `listed price=USD ${price}`,
    ];
    if (hidden) fields.push("hidden");
    rows.push(`    ${fields.join(" | ")}`);
    groups.set(representation, rows);
  }

  return [
    `${proxyType} package metadata (${packages.length} packages)`,
    ...[...groups].sort(([a], [b]) => a.localeCompare(b)).flatMap(([representation, rows]) => [
      `  ${representation} (${rows.length})`, ...rows,
    ]),
  ];
}

function checkPricing(product: CatProxiesPackage, catalog: ReturnType<typeof mapCatProxiesCatalog>) {
  const baseCents = getCatProxiesListedPriceBasisCents(product.price);
  const retailCents = priceWithMarkup(baseCents, markupPercent);
  const [mapped] = catalog.getPricingProducts();
  const offers = mapped?.variants.flatMap((variant) => variant.offers.map((offer) => ({ variant, offer }))) ?? [];
  if (!meetsMinimum(retailCents)) return offers.length === 0 ? "below minimum" : "mismatch";
  if (!mapped || offers.length !== 1) return "mismatch";

  const [{ variant, offer }] = offers;
  const record = catalog.getOrderCatalogPricing(mapped.id, variant.id, offer.id);
  if (product.proxyType === "DatacenterP" && [0, 1, 2, 3].some((count) =>
    offer.percentageTotals?.[count] !== priceWithMarkup(getCatProxiesListedPriceBasisCents(product.price, count), markupPercent))) {
    return "mismatch";
  }
  return record && record.supplierPackageId === product.id && record.catalogBasePriceCents === baseCents
    && record.pricingSource === "CATPROXIES_STORE" && record.markupPercent === String(markupPercent)
    && record.offer.totalCents === retailCents && offer.totalCents === retailCents ? "matched" : "mismatch";
}

function offerIdentifiers(catalog: ReturnType<typeof mapCatProxiesCatalog>) {
  return catalog.getPricingProducts().flatMap((product) => product.variants.flatMap((variant) =>
    variant.offers.map((offer) => [
      product.id, variant.id, offer.id, catalog.getOrderCatalogPricing(product.id, variant.id, offer.id)?.supplierPackageId,
    ])));
}

function inspectPackages(
  packages: readonly CatProxiesPackage[],
  sellingPricePolicy: CatProxiesSellingPricePolicy | null,
) {
  const shapes = new Map<string, number>();
  const problems = new Map<string, number>();
  const compatible: CatProxiesPackage[] = [];
  let hidden = 0;
  let belowMinimum = 0;
  let pricingMismatches = 0;
  let withIpCount = 0;
  let withSpeed = 0;

  for (const product of packages) {
    count(shapes, describeBandwidth(product.bandwidth));
    if (product.ips !== null) withIpCount += 1;
    if (product.speed !== null && product.speed > 0) withSpeed += 1;
    if (product.hidden === true) {
      hidden += 1;
      continue;
    }

    if (sellingPricePolicy === null) continue;
    try {
      const pricing = checkPricing(product, mapCatProxiesCatalog([product], sellingPricePolicy));
      compatible.push(product);
      if (pricing === "below minimum") belowMinimum += 1;
      if (pricing === "mismatch") pricingMismatches += 1;
    } catch (error) {
      count(problems, error instanceof CatProxiesMappingError ? error.issue : "unexpected mapping failure");
    }
  }

  const failed = sellingPricePolicy === null ? 0 : packages.length - hidden - compatible.length;
  const mappingCounts = sellingPricePolicy === null ? "mapping blocked: selling price policy not configured"
    : `${compatible.length} mapped, ${failed} mapping failures`;
  const packageCounts = `${packages.length} packages, ${hidden} hidden, ${mappingCounts}`;
  const shapeCounts = [
    `bandwidth: ${formatCounts(shapes) || "no samples"}`,
    `IP count present: ${withIpCount}`,
    `speed cap present: ${withSpeed}`,
  ].join(" | ");
  return {
    line: `PASS (${packageCounts} | ${shapeCounts})`,
    problems, compatible, failed, belowMinimum, pricingMismatches,
  };
}

function inspectDatacenterUnlimited(packages: readonly CatProxiesPackage[] | null, invalidBandwidthShape?: string) {
  let candidates = 0;
  let confirmed = 0;
  if (packages !== null) {
    for (const product of packages) {
      if (product.hidden || !(hasDatacenterUnlimitedTitle(product) || product.bandwidth === 0)) continue;
      candidates += 1;
      if (hasDatacenterUnlimitedTitle(product) && product.bandwidth === 0) confirmed += 1;
    }
  } else if (invalidBandwidthShape) {
    candidates = 1;
    if (invalidBandwidthShape === "numeric zero") confirmed = 1;
  }
  return { candidates, confirmed, conflicts: candidates - confirmed };
}

export async function verifySupplierIntegration({ includePackageMetadata = false } = {}) {
  const [account, datacenter, ipv6, countries] = await Promise.all([
    checkEndpoint(getCatProxiesAccount),
    checkEndpoint(() => getAllCatProxiesPackages({ proxyType: "DatacenterP" })),
    checkEndpoint(() => getAllCatProxiesPackages({ proxyType: "Ipv6p" })),
    checkEndpoint(getCatProxiesDatacenterCountries),
  ]);

  const sellingPricePolicy = readCatProxiesSellingPricePolicy();
  const purchaseVatBasisPoints = readCatProxiesPurchaseVatBasisPoints();
  const datacenterAudit = datacenter.ok ? inspectPackages(datacenter.value, sellingPricePolicy) : null;
  const ipv6Audit = ipv6.ok ? inspectPackages(ipv6.value, sellingPricePolicy) : null;
  const unlimitedAudit = inspectDatacenterUnlimited(
    datacenter.ok ? datacenter.value : null,
    datacenter.ok ? undefined : datacenter.unlimitedBandwidthShape,
  );
  const lines = [
    `Account /account: ${account.ok ? "PASS (authenticated)" : account.label}`,
    `DatacenterP /packages: ${datacenter.ok ? datacenterAudit?.line : datacenter.label}`,
    `Ipv6p /packages: ${ipv6.ok ? ipv6Audit?.line : ipv6.label}`,
    `Datacenter countries /packages/datacenterp-countries: ${countries.ok
      ? `PASS (${countries.value.allowedCountryCodes.length} allowed, ${countries.value.countries.filter(({ available }) => available > 0).length} with stock)`
      : countries.label}`,
  ];
  const compatible = [...(datacenterAudit?.compatible ?? []), ...(ipv6Audit?.compatible ?? [])];
  const allPackages = [...(datacenter.ok ? datacenter.value : []), ...(ipv6.ok ? ipv6.value : [])];
  const duplicateIds = allPackages.length - new Set(allPackages.map(({ id }) => id)).size;
  let identifiers = "not checked";
  if (compatible.length > 0 && sellingPricePolicy !== null) {
    try {
      const forward = offerIdentifiers(mapCatProxiesCatalog(compatible, sellingPricePolicy));
      const reverse = offerIdentifiers(mapCatProxiesCatalog([...compatible].reverse(), sellingPricePolicy));
      identifiers = forward.length === 0 ? "no sellable offers"
        : JSON.stringify(forward) === JSON.stringify(reverse) ? "stable under input reordering" : "unstable under input reordering";
    } catch (error) {
      identifiers = error instanceof DuplicateCatalogPackageError ? "conflicting internal offer IDs" : "combined catalog mapping failed";
    }
  }
  lines.push(`Identifiers: ${duplicateIds} duplicate supplier IDs in validated responses | mapped offer IDs ${identifiers}`);

  for (const [product, audit] of [["DatacenterP", datacenterAudit], ["Ipv6p", ipv6Audit]] as const) {
    if (audit?.problems.size) lines.push(`${product} unsupported fields/configurations: ${formatCounts(audit.problems)}`);
  }
  const belowMinimum = (datacenterAudit?.belowMinimum ?? 0) + (ipv6Audit?.belowMinimum ?? 0);
  const pricingMismatches = (datacenterAudit?.pricingMismatches ?? 0) + (ipv6Audit?.pricingMismatches ?? 0);
  lines.push(sellingPricePolicy === null
    ? "Selling price policy: BLOCKED (set CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional)"
    : markupPercent !== 12
      ? `Selling price policy: BLOCKED (requires 12% markup; configured ${markupPercent}%)`
      : "Selling price policy: listed-price-provisional (provisional until client confirmation; listed package price plus applicable Datacenter add-ons, then 12% markup)");
  lines.push(sellingPricePolicy === null
    ? "Pricing: BLOCKED (configure the listed-price policy)"
    : markupPercent !== 12
      ? "Pricing: BLOCKED (the listed-price policy requires a 12% markup)"
      : `Pricing: ${compatible.length - belowMinimum - pricingMismatches} matched, ${belowMinimum} below $10, ${pricingMismatches} mismatches | final prices rounded to cents`);
  lines.push(`Actual supplier acquisition cost: UNCONFIRMED | VAT: ${purchaseVatBasisPoints === null ? "unconfirmed" : "configured but not used in provisional selling prices"}`
    + " | additional supplier charges: UNCONFIRMED | keep real payments and supplier purchases disabled until confirmed");

  lines.push(`Datacenter Unlimited: ${unlimitedAudit.conflicts > 0
    ? `FAIL (${unlimitedAudit.conflicts} contradictory candidates) | expected title Unlimited with numeric zero bandwidth`
    : unlimitedAudit.candidates > 0
      ? `PASS (${unlimitedAudit.confirmed} packages use title Unlimited with numeric zero bandwidth)`
      : datacenter.ok ? "no candidates observed | confirmed representation: title Unlimited with numeric zero bandwidth"
        : "package validation failed | expected title Unlimited with numeric zero bandwidth"}`);
  if (includePackageMetadata) {
    lines.push(
      ...packageMetadataLines("DatacenterP", datacenter.ok ? datacenter.value : null),
      ...packageMetadataLines("Ipv6p", ipv6.ok ? ipv6.value : null),
    );
  }

  const ok = sellingPricePolicy !== null && markupPercent === 12 && account.ok && datacenter.ok && ipv6.ok && countries.ok
    && datacenterAudit !== null && ipv6Audit !== null
    && datacenterAudit.compatible.length > 0 && ipv6Audit.compatible.length > 0
    && datacenterAudit.failed === 0 && ipv6Audit.failed === 0 && pricingMismatches === 0
    && duplicateIds === 0 && identifiers === "stable under input reordering" && unlimitedAudit.conflicts === 0;
  lines.push(`Verification: ${ok ? "PASS" : "Review reported checks"}`);
  return { ok, lines };
}
