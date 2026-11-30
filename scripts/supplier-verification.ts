import { DuplicateCatalogPackageError, markupPercent } from "../app/lib/catalog/catalog.server";
import { meetsMinimum, priceWithMarkup } from "../app/lib/catalog/pricing";
import { CatProxiesMappingError, mapCatProxiesCatalog } from "../app/lib/supplier/catalog-mapping.server";
import {
  CatProxiesError, CatProxiesStoreResponseError, describeBandwidth, getAllCatProxiesPackages, getCatProxiesAccount,
  getCatProxiesDatacenterCountries, hasDatacenterUnlimitedTitle, type CatProxiesPackage,
} from "../app/lib/supplier/catproxies.server";

async function checkEndpoint<T>(read: () => Promise<T>) {
  try {
    return { ok: true, value: await read() } as const;
  } catch (error) {
    const code = error instanceof CatProxiesError ? error.code : "unexpected_error";
    const status = error instanceof CatProxiesError && error.status ? `, HTTP ${error.status}` : "";
    const storeError = error instanceof CatProxiesStoreResponseError ? error : undefined;
    const shape = storeError?.bandwidthShape ? ` (${storeError.bandwidthShape})` : "";
    const field = storeError ? `, field ${storeError.field}${shape}` : "";
    const unlimitedBandwidthShape = storeError?.unlimitedBandwidthShape;
    return { ok: false, label: `FAIL (${code}${status}${field})`, unlimitedBandwidthShape } as const;
  }
}

function count(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function formatCounts(counts: Map<string, number>) {
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([key, quantity]) => `${key} ${quantity}`).join(", ");
}

function checkPricing(product: CatProxiesPackage, catalog: ReturnType<typeof mapCatProxiesCatalog>) {
  const baseCents = Math.round(product.resellerPrice * 100);
  const retailCents = priceWithMarkup(baseCents, markupPercent);
  const [mapped] = catalog.getPricingProducts();
  const offers = mapped?.variants.flatMap((variant) => variant.offers.map((offer) => ({ variant, offer }))) ?? [];
  if (!meetsMinimum(retailCents)) return offers.length === 0 ? "below minimum" : "mismatch";
  if (!mapped || offers.length !== 1) return "mismatch";

  const [{ variant, offer }] = offers;
  const record = catalog.getOrderCatalogPricing(mapped.id, variant.id, offer.id);
  return record && record.supplierPackageId === product.packageId && record.catalogBasePriceCents === baseCents
    && record.pricingSource === "CATPROXIES_STORE" && record.markupPercent === String(markupPercent)
    && record.offer.totalCents === retailCents && offer.totalCents === retailCents ? "matched" : "mismatch";
}

function offerIdentifiers(catalog: ReturnType<typeof mapCatProxiesCatalog>) {
  return catalog.getPricingProducts().flatMap((product) => product.variants.flatMap((variant) =>
    variant.offers.map((offer) => [
      product.id, variant.id, offer.id, catalog.getOrderCatalogPricing(product.id, variant.id, offer.id)?.supplierPackageId,
    ])));
}

function inspectStore(packages: readonly CatProxiesPackage[]) {
  const shapes = new Map<string, number>();
  const problems = new Map<string, number>();
  const compatible: CatProxiesPackage[] = [];
  let hidden = 0;
  let belowMinimum = 0;
  let pricingMismatches = 0;
  let withoutVisibility = 0;
  let withIpCount = 0;
  let withSpeed = 0;

  for (const product of packages) {
    count(shapes, describeBandwidth(product.bandwidth));
    if (product.hidden === undefined) withoutVisibility += 1;
    if (product.ips !== null) withIpCount += 1;
    if (product.speed !== null) withSpeed += 1;
    if (product.hidden === true) {
      hidden += 1;
      continue;
    }

    try {
      const pricing = checkPricing(product, mapCatProxiesCatalog([product]));
      compatible.push(product);
      if (pricing === "below minimum") belowMinimum += 1;
      if (pricing === "mismatch") pricingMismatches += 1;
    } catch (error) {
      count(problems, error instanceof CatProxiesMappingError ? error.issue : "unexpected mapping failure");
    }
  }

  const failed = packages.length - hidden - compatible.length;
  const packageCounts = `${packages.length} packages, ${hidden} hidden, ${compatible.length} mapped, ${failed} mapping failures`;
  const shapeCounts = [
    `bandwidth: ${formatCounts(shapes) || "no samples"}`,
    `IP count present: ${withIpCount}`,
    `speed present: ${withSpeed}`,
    `visibility missing: ${withoutVisibility}`,
  ].join(" | ");
  return {
    line: `PASS (${packageCounts} | ${shapeCounts})`,
    problems, compatible, failed, belowMinimum, pricingMismatches,
  };
}

export async function verifySupplierIntegration() {
  const [account, datacenter, ipv6, countries] = await Promise.all([
    checkEndpoint(getCatProxiesAccount),
    checkEndpoint(() => getAllCatProxiesPackages({ proxyType: "DatacenterP" })),
    checkEndpoint(() => getAllCatProxiesPackages({ proxyType: "Ipv6p" })),
    checkEndpoint(getCatProxiesDatacenterCountries),
  ]);

  const datacenterAudit = datacenter.ok ? inspectStore(datacenter.value) : null;
  const ipv6Audit = ipv6.ok ? inspectStore(ipv6.value) : null;
  const lines = [
    `Account /account: ${account.ok ? "PASS (authenticated)" : account.label}`,
    `DatacenterP /store: ${datacenter.ok ? datacenterAudit?.line : datacenter.label}`,
    `Ipv6p /store: ${ipv6.ok ? ipv6Audit?.line : ipv6.label}`,
    `Datacenter countries: ${countries.ok
      ? `PASS (${countries.value.allowedCountryCodes.length} allowed, ${countries.value.countries.filter(({ available }) => available > 0).length} with stock)`
      : countries.label}`,
  ];
  const compatible = [...(datacenterAudit?.compatible ?? []), ...(ipv6Audit?.compatible ?? [])];
  const allPackages = [...(datacenter.ok ? datacenter.value : []), ...(ipv6.ok ? ipv6.value : [])];
  const duplicateIds = allPackages.length - new Set(allPackages.map(({ packageId }) => packageId)).size;
  let identifiers = "not checked";
  if (compatible.length > 0) {
    try {
      const forward = offerIdentifiers(mapCatProxiesCatalog(compatible));
      const reverse = offerIdentifiers(mapCatProxiesCatalog([...compatible].reverse()));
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
  lines.push(`Pricing: ${compatible.length - belowMinimum - pricingMismatches} matched, ${belowMinimum} below minimum, ${pricingMismatches} mismatches`);

  const unlimited = new Map<string, number>();
  if (datacenter.ok) {
    for (const product of datacenter.value) {
      if (hasDatacenterUnlimitedTitle(product)) count(unlimited, describeBandwidth(product.bandwidth));
    }
  } else if (datacenter.unlimitedBandwidthShape) {
    count(unlimited, datacenter.unlimitedBandwidthShape);
  }
  lines.push(`Datacenter Unlimited: ${unlimited.size > 0
    ? `title-based candidates (${formatCounts(unlimited)}) | encoding requires confirmation`
    : datacenter.ok ? "no labeled candidates | encoding unconfirmed" : "store validation failed | encoding unconfirmed"}`);

  const ok = account.ok && datacenter.ok && ipv6.ok && countries.ok
    && datacenterAudit !== null && ipv6Audit !== null
    && datacenterAudit.compatible.length > 0 && ipv6Audit.compatible.length > 0
    && datacenterAudit.failed === 0 && ipv6Audit.failed === 0 && pricingMismatches === 0
    && duplicateIds === 0 && identifiers === "stable under input reordering" && unlimited.size === 0;
  lines.push(`Verification: ${ok ? "PASS" : "Review reported checks"}`);
  return { ok, lines };
}
