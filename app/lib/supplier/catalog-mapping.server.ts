import "server-only";

import {
  buildCatalog, buildDatacenterVariant, buildIpv6SpeedVariant, buildIpv6TrafficVariant, ipv6TrafficTermDays, markupPercent,
  type DatacenterCatalogPlan, type Ipv6SpeedCatalogPlan, type TrafficCatalogPlan,
} from "../catalog/catalog.server";
import { supplierSnapshot } from "../catalog/supplier-snapshot";
import { hasDatacenterUnlimitedTitle, type CatProxiesPackage } from "./catproxies.server";

// Keep the existing persisted pricing source identifier.
const pricingSource = "CATPROXIES_STORE";
const listedPricePolicy = "listed-price-provisional";
const maxCatalogInteger = 2_147_483_647;

function isPositiveCatalogInteger(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value > 0 && value <= maxCatalogInteger;
}

type MappingIssue = "hidden" | "id" | "days" | "price" | "bandwidth" | "ips" | "speed"
  | "selling price policy" | "markup" | "Datacenter unlimited bandwidth" | "IPv6 Bandwidth term";

export class CatProxiesMappingError extends Error {
  constructor(readonly issue: MappingIssue) {
    super("CatProxies catalog contains an invalid package configuration.");
  }
}

export function readCatProxiesPurchaseVatBasisPoints() {
  const percent = process.env.CATPROXIES_PURCHASE_VAT_PERCENT?.trim();
  if (!percent || !/^\d+(?:\.\d{1,2})?$/.test(percent) || Number(percent) > 100) return null;
  return Math.round(Number(percent) * 100);
}

export type CatProxiesSellingPricePolicy = typeof listedPricePolicy;

export function readCatProxiesSellingPricePolicy(): CatProxiesSellingPricePolicy | null {
  return process.env.CATPROXIES_SELLING_PRICE_POLICY?.trim() === listedPricePolicy ? listedPricePolicy : null;
}

export function getCatProxiesListedPriceBasisCents(price: number, addOnCount = 0) {
  const priceCents = Math.round(price * 100);
  if (!isPositiveCatalogInteger(priceCents) || priceCents / 100 !== price) throw new CatProxiesMappingError("price");
  if (!Number.isSafeInteger(addOnCount) || addOnCount < 0 || addOnCount > 3) throw new CatProxiesMappingError("price");
  // Keep fractional cents until the pricing engine rounds the final selling total.
  const basisCents = priceCents * (100 + addOnCount * supplierSnapshot.datacenter.addOnPercent) / 100;
  if (!Number.isFinite(basisCents) || basisCents > Number.MAX_SAFE_INTEGER) throw new CatProxiesMappingError("price");
  return basisCents;
}

export function mapCatProxiesCatalog(
  packages: readonly CatProxiesPackage[],
  sellingPricePolicy = readCatProxiesSellingPricePolicy(),
) {
  if (sellingPricePolicy !== listedPricePolicy) throw new CatProxiesMappingError("selling price policy");
  if (markupPercent !== 12) throw new CatProxiesMappingError("markup");

  const supplierIds = new Set<string>();
  const datacenter: DatacenterCatalogPlan<typeof pricingSource>[] = [];
  const ipv6Speed: Ipv6SpeedCatalogPlan<typeof pricingSource>[] = [];
  const ipv6Traffic: TrafficCatalogPlan<typeof pricingSource>[] = [];

  for (const product of packages) {
    const { proxyType, hidden, id, bandwidth, days, ips, speed, price } = product;
    if (hidden === true || (proxyType !== "DatacenterP" && proxyType !== "Ipv6p")) continue;
    if (hidden !== false) throw new CatProxiesMappingError("hidden");
    if (!id.trim()) throw new CatProxiesMappingError("id");
    if (!isPositiveCatalogInteger(days)) throw new CatProxiesMappingError("days");
    if (proxyType === "DatacenterP" && ![1, 7, 30].includes(days)) {
      throw new CatProxiesMappingError("days");
    }
    if (supplierIds.has(id)) throw new Error("CatProxies catalog contains a duplicate supplier package ID.");
    supplierIds.add(id);
    const catalogPrice = {
      supplierPackageId: id, catalogBasePriceCents: getCatProxiesListedPriceBasisCents(price), pricingSource,
    } as const;

    if (proxyType === "DatacenterP") {
      const titledUnlimited = hasDatacenterUnlimitedTitle(product);
      if ((bandwidth === 0) !== titledUnlimited) throw new CatProxiesMappingError("Datacenter unlimited bandwidth");
      if (typeof bandwidth !== "number" || (bandwidth !== 0 && !isPositiveCatalogInteger(bandwidth))) {
        throw new CatProxiesMappingError("bandwidth");
      }
      if (speed !== null && speed !== 0) throw new CatProxiesMappingError("speed");
      if (!isPositiveCatalogInteger(ips)) throw new CatProxiesMappingError("ips");
      datacenter.push({
        days, bandwidth, ips, ...catalogPrice,
        addOnPriceBasesCents: [
          getCatProxiesListedPriceBasisCents(price, 1),
          getCatProxiesListedPriceBasisCents(price, 2),
          getCatProxiesListedPriceBasisCents(price, 3),
        ],
      });
    } else if (ips !== null) {
      throw new CatProxiesMappingError("ips");
    } else if (speed !== null && speed !== 0) {
      if (!isPositiveCatalogInteger(speed)) throw new CatProxiesMappingError("speed");
      ipv6Speed.push({ days, speed, ...catalogPrice });
    } else {
      // The traffic variant uses bandwidth alone as its ID and has one fixed term.
      if (typeof bandwidth !== "number" || !isPositiveCatalogInteger(bandwidth)) throw new CatProxiesMappingError("bandwidth");
      if (days !== ipv6TrafficTermDays) throw new CatProxiesMappingError("IPv6 Bandwidth term");
      ipv6Traffic.push({ bandwidth, ...catalogPrice });
    }
  }

  datacenter.sort((a, b) => a.days - b.days || a.ips - b.ips || a.bandwidth - b.bandwidth);
  ipv6Speed.sort((a, b) => a.speed - b.speed || a.days - b.days);
  ipv6Traffic.sort((a, b) => a.bandwidth - b.bandwidth);

  return buildCatalog<typeof pricingSource>({
    ...(datacenter.length > 0 && { datacenter: [buildDatacenterVariant(datacenter)] }),
    ...(ipv6Speed.length > 0 || ipv6Traffic.length > 0 ? {
      ipv6: [
        ...(ipv6Speed.length > 0 ? [buildIpv6SpeedVariant(ipv6Speed)] : []),
        ...(ipv6Traffic.length > 0 ? [buildIpv6TrafficVariant(ipv6Traffic)] : []),
      ],
    } : {}),
  });
}
