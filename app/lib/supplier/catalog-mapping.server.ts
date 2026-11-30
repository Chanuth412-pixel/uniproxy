import "server-only";

import {
  buildCatalog, buildDatacenterVariant, buildIpv6SpeedVariant, buildIpv6TrafficVariant, ipv6TrafficTermDays,
  type DatacenterCatalogPlan, type Ipv6SpeedCatalogPlan, type TrafficCatalogPlan,
} from "../catalog/catalog.server";
import type { CatProxiesPackage } from "./catproxies.server";

const pricingSource = "CATPROXIES_STORE";
const maxCatalogInteger = 2_147_483_647;

function isPositiveCatalogInteger(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value > 0 && value <= maxCatalogInteger;
}

type MappingIssue = "hidden" | "packageId" | "days" | "resellerPrice" | "bandwidth" | "ips" | "speed"
  | "Datacenter zero bandwidth" | "IPv6 Bandwidth term";

export class CatProxiesMappingError extends Error {
  constructor(readonly issue: MappingIssue) {
    super("CatProxies store contains an invalid package configuration.");
  }
}

function normalizeBandwidth(value: CatProxiesPackage["bandwidth"]) {
  const bandwidth = typeof value === "string" && /^\d+(?:\.0+)?$/.test(value) ? Number(value) : value;
  if (typeof bandwidth !== "number" || (bandwidth !== 0 && !isPositiveCatalogInteger(bandwidth))) {
    throw new CatProxiesMappingError("bandwidth");
  }
  return bandwidth;
}

export function mapCatProxiesCatalog(packages: readonly CatProxiesPackage[]) {
  const supplierIds = new Set<string>();
  const datacenter: DatacenterCatalogPlan<typeof pricingSource>[] = [];
  const ipv6Speed: Ipv6SpeedCatalogPlan<typeof pricingSource>[] = [];
  const ipv6Traffic: TrafficCatalogPlan<typeof pricingSource>[] = [];

  for (const { proxyType, hidden, packageId, bandwidth: rawBandwidth, days, ips, speed, resellerPrice } of packages) {
    if (hidden === true || (proxyType !== "DatacenterP" && proxyType !== "Ipv6p")) continue;
    if (hidden !== false) throw new CatProxiesMappingError("hidden");
    if (!packageId.trim()) throw new CatProxiesMappingError("packageId");
    if (!isPositiveCatalogInteger(days)) throw new CatProxiesMappingError("days");
    if (supplierIds.has(packageId)) throw new Error("CatProxies store contains a duplicate supplier package ID.");
    supplierIds.add(packageId);

    // Treat the store's resellerPrice as the supplier cost in USD, pending final client confirmation.
    const catalogBasePriceCents = Math.round(resellerPrice * 100);
    if (!isPositiveCatalogInteger(catalogBasePriceCents) || catalogBasePriceCents / 100 !== resellerPrice) {
      throw new CatProxiesMappingError("resellerPrice");
    }
    const price = { supplierPackageId: packageId, catalogBasePriceCents, pricingSource } as const;
    const bandwidth = normalizeBandwidth(rawBandwidth);

    if (proxyType === "DatacenterP") {
      // Only IPv6 documents a zero-bandwidth sentinel in the reseller API.
      if (bandwidth === 0) throw new CatProxiesMappingError("Datacenter zero bandwidth");
      if (speed !== null) throw new CatProxiesMappingError("speed");
      if (!isPositiveCatalogInteger(ips)) throw new CatProxiesMappingError("ips");
      datacenter.push({ days, bandwidth, ips, ...price });
    } else if (ips !== null) {
      throw new CatProxiesMappingError("ips");
    } else if (bandwidth === 0) {
      if (!isPositiveCatalogInteger(speed)) throw new CatProxiesMappingError("speed");
      ipv6Speed.push({ days, speed, ...price });
    } else {
      // The traffic variant uses bandwidth alone as its ID and has one fixed term.
      if (speed !== null) throw new CatProxiesMappingError("speed");
      if (days !== ipv6TrafficTermDays) throw new CatProxiesMappingError("IPv6 Bandwidth term");
      ipv6Traffic.push({ bandwidth, ...price });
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
