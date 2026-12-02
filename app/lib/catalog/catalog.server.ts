import "server-only";

import { eligibleOffers, formatTotal, getOfferTitle, meetsMinimum, optionLabel, priceWithMarkup } from "./pricing";
import { availableProductIds, isProductAvailable } from "./product-availability";
import { products, type ProductId } from "./products";
import { supplierSnapshot as source } from "./supplier-snapshot";
import type { Choice, ChoiceGroup, Extra, Offer, PublicProduct, Variant } from "./types";

const defaultMarkupPercent = 12;
export const markupPercent = Number(process.env.PROXY_MARKUP_PERCENT?.trim() || defaultMarkupPercent);
if (!Number.isFinite(markupPercent) || markupPercent < 0 || markupPercent > 10_000) {
  throw new Error("PROXY_MARKUP_PERCENT must be a number between 0 and 10000.");
}

export type CatalogPricingSource = "TEMPORARY_CATALOG" | "CATPROXIES_STORE";

type CatalogPrice<Source extends CatalogPricingSource> = {
  readonly supplierPackageId: string | null;
  readonly catalogBasePriceCents: number;
  readonly pricingSource: Source;
};

type CatalogOffer<Source extends CatalogPricingSource = "TEMPORARY_CATALOG"> = CatalogPrice<Source> & {
  readonly offer: Offer;
  readonly markupPercent: string;
};

type CatalogVariant<Source extends CatalogPricingSource = "TEMPORARY_CATALOG"> =
  Omit<Variant, "offers"> & { offers: readonly CatalogOffer<Source>[] };

type CatalogRecord<Source extends CatalogPricingSource> = CatalogOffer<Source> & {
  readonly productId: ProductId;
  readonly variantId: string;
  readonly packageId: string;
};

export type DatacenterCatalogPlan<Source extends CatalogPricingSource> =
  CatalogPrice<Source> & {
    days: number;
    bandwidth: number;
    ips: number;
    addOnPriceBasesCents?: readonly [number, number, number];
  };
export type Ipv6SpeedCatalogPlan<Source extends CatalogPricingSource> =
  CatalogPrice<Source> & { speed: number; days: number };
export type TrafficCatalogPlan<Source extends CatalogPricingSource> =
  CatalogPrice<Source> & { bandwidth: number };

function sellingPrice(supplierCents: number) {
  return priceWithMarkup(supplierCents, markupPercent);
}

const periods: Readonly<Partial<Record<number, string>>> = {
  1: "1 day", 7: "1 week", 30: "1 month", 60: "2 months", 90: "3 months",
};
type Pack = readonly [quantity: number, supplierCents: number];

function durationGroup(days: readonly number[], display: ChoiceGroup["display"]): ChoiceGroup {
  return {
    id: "duration", label: "Duration", display,
    options: days.map((amount) => ({ id: String(amount), label: periods[amount] ?? `${amount} days`, amount })),
  };
}

function ipGroup(counts: readonly number[], kind: "quantity" | "tiles", isp = false): ChoiceGroup {
  return {
    id: "ips",
    label: kind === "quantity" ? (isp ? "Number of IPs" : "IP pool size") : "IP package",
    display: kind,
    options: counts.map((amount) => ({ id: String(amount), label: `${amount.toLocaleString("en-US")} ${amount === 1 ? "IP" : "IPs"}`, amount })),
    stops: isp ? [25, 50, 75] : [500, 2500, 7500],
    numberInput: isp,
  };
}

type OfferDetails = Pick<Offer, "basis" | "extraFees" | "percentageTotals">;

function makeCatalogOffer<Source extends CatalogPricingSource>(
  choices: Readonly<Record<string, string>>, price: CatalogPrice<Source>, details?: OfferDetails,
): CatalogOffer<Source> {
  return {
    offer: { id: Object.values(choices).join("."), choices, totalCents: sellingPrice(price.catalogBasePriceCents), ...details },
    ...price,
    markupPercent: String(markupPercent),
  };
}

function temporaryPrice(catalogBasePriceCents: number): CatalogPrice<"TEMPORARY_CATALOG"> {
  return { supplierPackageId: null, catalogBasePriceCents, pricingSource: "TEMPORARY_CATALOG" };
}

function makeOffer(choices: Readonly<Record<string, string>>, supplierCents: number, details?: OfferDetails): CatalogOffer {
  return makeCatalogOffer(choices, temporaryPrice(supplierCents), details);
}

type VariantOptions = Pick<Variant, "id" | "label" | "description" | "includes" | "defaultOffer" | "fixedTerm" | "fixedTermDays" | "note">;

function trafficCatalogVariant<Source extends CatalogPricingSource>(
  plans: readonly TrafficCatalogPlan<Source>[], variant: VariantOptions,
): CatalogVariant<Source> {
  return {
    ...variant,
    heading: "Select your traffic package",
    groups: [{
      id: "traffic", label: "Traffic", display: "tiles",
      options: plans.map(({ bandwidth: amount }) => ({ id: String(amount), label: `${amount.toLocaleString("en-US")} GB`, amount })),
    }],
    offers: plans.map(({ bandwidth: amount, ...price }) =>
      makeCatalogOffer({ traffic: String(amount) }, price, { basis: { amount, unit: "GB" } })),
  };
}

function trafficVariant(packs: readonly Pack[], variant: VariantOptions): CatalogVariant {
  return trafficCatalogVariant(packs.map(([bandwidth, cents]) => ({ bandwidth, ...temporaryPrice(cents) })), variant);
}

const datacenterExtras: readonly Extra[] = [
  { id: "concurrency", label: "High concurrency", description: "Increase the limit to 10 connections per IP.", kind: "percentage", amount: source.datacenter.addOnPercent, minimumIps: source.datacenter.highConcurrencyMinimum },
  { id: "priority", label: "High priority", description: "Priority routing for steadier connections.", kind: "percentage", amount: source.datacenter.addOnPercent },
  { id: "whitelist", label: "Extra whitelist slots", description: "Use three whitelisted IP addresses instead of one.", kind: "percentage", amount: source.datacenter.addOnPercent },
];

function sortedChoices(amounts: readonly number[]) {
  return [...new Set(amounts)].sort((a, b) => a - b);
}

const datacenterBandwidthLabels: Readonly<Partial<Record<number, Pick<Choice, "label" | "note">>>> = {
  250: { label: "250 GB", note: "Light use" },
  1000: { label: "1 TB", note: "Everyday work" },
  5000: { label: "5 TB", note: "High volume" },
  0: { label: "Unlimited", note: "From 1,000 IPs" },
};

export function buildDatacenterVariant<Source extends CatalogPricingSource>(
  plans: readonly DatacenterCatalogPlan<Source>[], description = "Dedicated IPs with a shared bandwidth allowance.",
): CatalogVariant<Source> {
  const bandwidth = [...new Set(plans.map((plan) => plan.bandwidth))]
    .sort((a, b) => Number(a === 0) - Number(b === 0) || a - b);
  return {
    id: "datacenter",
    label: "Datacenter",
    heading: "Build your datacenter plan",
    description,
    groups: [
      durationGroup(sortedChoices(plans.map(({ days }) => days)), "segment"),
      {
        id: "bandwidth", label: "Bandwidth", display: "tiles",
        options: bandwidth.map((amount) => ({
          id: String(amount), ...(datacenterBandwidthLabels[amount] ?? { label: `${amount.toLocaleString("en-US")} GB` }),
        })),
      },
      ipGroup(sortedChoices(plans.map(({ ips }) => ips)), "quantity"),
    ],
    offers: plans.map(({ days, bandwidth: gb, ips, addOnPriceBasesCents, ...price }) => {
      const entry = makeCatalogOffer(
        { duration: String(days), bandwidth: String(gb), ips: String(ips) },
        price, { basis: { amount: days, unit: "day" } },
      );
      entry.offer.percentageTotals = [
        entry.offer.totalCents,
        ...(addOnPriceBasesCents ?? [1, 2, 3].map((count) =>
          price.catalogBasePriceCents * (100 + count * source.datacenter.addOnPercent) / 100)).map(sellingPrice),
      ];
      return entry;
    }),
    defaultOffer: "30.1000.1000",
    extras: datacenterExtras,
    includes: ["10 Gbps network", "HTTP, SOCKS5 and UDP", "Username and password or IP binding", "Static or rotating per connection", "IP allocation by country"],
    note: "Split your IPs across the listed countries in the checkout preview.",
  };
}

function datacenterVariant(): CatalogVariant {
  const plans = ([1, 7, 30] as const).flatMap((days) => source.datacenter.periods[days].flatMap(([ips, prices]) =>
    prices.flatMap((cents, index) => cents === null ? [] : [{
      days, ips, bandwidth: source.datacenter.bandwidth[index], ...temporaryPrice(cents),
    }])));
  return buildDatacenterVariant(plans, "15,000 IPs across country pools on a 10 Gbps network.");
}

function ispVariant(tier: "standard" | "clean"): CatalogVariant {
  const isClean = tier === "clean";
  const offers = source.isp[tier].flatMap(([duration, perIp, replacement, min, max]) =>
    Array.from({ length: max - min + 1 }, (_, index) => {
      const ips = min + index;
      return makeOffer({ duration: String(duration), ips: String(ips) }, perIp * ips, {
        basis: { amount: ips, unit: "IP" },
        extraFees: { replacements: sellingPrice(replacement) },
      });
    }));

  return {
    id: tier,
    label: isClean ? "Clean Score" : "Standard ISP",
    heading: "Build your static ISP plan",
    description: isClean ? "Dedicated addresses checked before delivery." : "Dedicated ISP-registered IPs with unlimited traffic.",
    groups: [
      durationGroup(source.isp[tier].map(([duration]) => duration), "tiles"),
      ipGroup(Array.from({ length: 100 }, (_, index) => index + 1), "quantity", true),
    ],
    offers,
    defaultOffer: "30.10",
    extras: [
      { id: "carrier", label: "Choose the carrier (ASN)", description: "Specify an internet provider where a carrier is listed.", kind: "per-ip", amount: sellingPrice(source.isp.carrierPerIp) },
      { id: "udp", label: "UDP support", description: "Limit the selection to IPs that support UDP over SOCKS5.", kind: "free", amount: 0 },
      { id: "replacements", label: "IP replacements", description: "Add credits to swap addresses later.", kind: "quantity", amount: 0, maximum: source.isp.replacementMaximum },
    ],
    locations: "isp",
    includes: ["Dedicated static IPs", "Unlimited traffic", "Location and optional carrier selection", "HTTP and SOCKS5 on one port"],
    note: "The base price per IP is the same across countries.",
  };
}

const ipv6Includes = ["Rotating or static sessions", "Country targeting", "HTTP and SOCKS5", "Username and password authentication"];

export function buildIpv6SpeedVariant<Source extends CatalogPricingSource>(plans: readonly Ipv6SpeedCatalogPlan<Source>[]): CatalogVariant<Source> {
  return {
    id: "speed", label: "Unlimited", heading: "Pick your speed", description: "Unlimited traffic at a fixed speed.",
    groups: [
      { id: "speed", label: "Connection speed", display: "tiles", options: sortedChoices(plans.map(({ speed }) => speed)).map((amount) => ({
        id: String(amount), amount, label: amount === 1000 ? "1 Gbps" : `${amount} Mbps`,
      })) },
      durationGroup(sortedChoices(plans.map(({ days }) => days)), "tiles"),
    ],
    offers: plans.map(({ speed, days, ...price }) =>
      makeCatalogOffer({ speed: String(speed), duration: String(days) }, price, { basis: { amount: days, unit: "day" } })),
    defaultOffer: "30.1",
    includes: ["Unlimited traffic", ...ipv6Includes],
    durationCards: true,
  };
}

export const ipv6TrafficTermDays = 30;

export function buildIpv6TrafficVariant<Source extends CatalogPricingSource>(plans: readonly TrafficCatalogPlan<Source>[]): CatalogVariant<Source> {
  return trafficCatalogVariant(plans, {
    id: "traffic", label: "Per GB", description: "IPv6 traffic packages for a 30-day term.",
    defaultOffer: "100", fixedTerm: "30 days", fixedTermDays: ipv6TrafficTermDays, includes: ipv6Includes,
  });
}

const buildPlans: Record<ProductId, () => readonly CatalogVariant[]> = {
  residential: () => [
    trafficVariant(source.residential.standard, {
      id: "standard", label: "Standard pool", description: "Traffic packages on the standard residential pool.", defaultOffer: "10",
      includes: ["20M+ residential IPs", "Country, region and ISP targeting", "Gateway selection", "Rotating and sticky sessions", "Unlimited concurrent connections", "HTTP and SOCKS5"],
    }),
    trafficVariant(source.residential.premium, {
      id: "premium", label: "Premium pool", description: "Traffic packages on the premium residential pool.", defaultOffer: "10",
      includes: ["Premium residential addresses", "Country, city and region targeting", "Rotating and sticky sessions", "Username and password authentication", "HTTP and SOCKS5"],
    }),
  ],
  "unlimited-residential": () => [{
    id: "unlimited", label: "Unlimited Residential", heading: "Select a term",
    description: "Unlimited residential traffic billed for the selected term.",
    groups: [durationGroup([1, 7, 30], "tiles")],
    offers: source.unlimitedResidential.map(([duration, rate]) => makeOffer({ duration: String(duration) }, duration * rate, { basis: { amount: duration, unit: "day" } })),
    defaultOffer: "1",
    includes: ["Unmetered traffic", "Country targeting", "HTTP, SOCKS5 and UDP"],
    durationCards: true,
  }],
  datacenter: () => [datacenterVariant()],
  mobile: () => [trafficVariant(source.mobile, {
    id: "mobile", label: "Mobile", description: "Traffic packages on real 4G and 5G carrier IPs.", defaultOffer: "10",
    includes: ["5M+ cellular IPs", "150+ countries", "Country, region and carrier targeting", "Rotating and sticky sessions", "Username and password authentication", "HTTP and SOCKS5"],
  })],
  isp: () => [ispVariant("standard"), ispVariant("clean")],
  ipv6: () => [
    buildIpv6SpeedVariant(source.ipv6.speed.flatMap(([speed, prices]) => ([1, 7, 30] as const).map((days, index) => ({
      speed, days, ...temporaryPrice(prices[index]),
    })))),
    buildIpv6TrafficVariant(source.ipv6.traffic.map(([bandwidth, cents]) => ({ bandwidth, ...temporaryPrice(cents) }))),
  ],
  dedicated: () => source.dedicated.categories.map((category) => {
    const packs = source.dedicated.packs[category.pack];
    return {
      id: category.id, label: category.label, heading: "Build your dedicated ISP plan",
      description: "Exclusive static IPs for a 30-day term.",
      groups: [ipGroup(packs.map(([qty]) => qty), "tiles")],
      offers: packs.map(([ips, cents]) => makeOffer({ ips: String(ips) }, cents, { basis: { amount: ips, unit: "IP" } })),
      defaultOffer: "20",
      fixedTerm: "30 days",
      includes: products.dedicated.highlights,
      locations: "dedicated",
      countryIds: category.countries,
    };
  }),
};

function catalogKey(productId: string, variantId: string, packageId: string) {
  return JSON.stringify([productId, variantId, packageId]);
}

export class DuplicateCatalogPackageError extends Error {
  constructor(key: string) {
    super(`Duplicate catalog package ${key}.`);
  }
}

export function buildCatalog<Source extends CatalogPricingSource>(
  plansByProduct: Readonly<Partial<Record<ProductId, readonly CatalogVariant<Source>[]>>>,
) {
  const publicProducts = new Map<ProductId, PublicProduct>();
  const records = new Map<string, CatalogRecord<Source>>();

  for (const productId of Object.keys(plansByProduct) as ProductId[]) {
    const variants = (plansByProduct[productId] ?? []).map(({ offers, ...variant }) => {
      const publicOffers = offers.map((entry) => {
        const packageId = entry.offer.id;
        const key = catalogKey(productId, variant.id, packageId);
        if (records.has(key)) throw new DuplicateCatalogPackageError(key);
        records.set(key, { ...entry, productId, variantId: variant.id, packageId });
        return entry.offer;
      });
      return { ...variant, offers: eligibleOffers(publicOffers) };
    });
    publicProducts.set(productId, { id: productId, variants });
  }

  return {
    getAvailableProduct(id: string | null) {
      return isProductAvailable(id) ? publicProducts.get(id) : undefined;
    },
    getPricingProducts() {
      return availableProductIds.flatMap((id) => publicProducts.get(id) ?? []);
    },
    getOrderCatalogPricing(productId: string, variantId: string, packageId: string) {
      if (!isProductAvailable(productId)) return null;
      const record = records.get(catalogKey(productId, variantId, packageId));
      return record && meetsMinimum(record.offer.totalCents) ? record : null;
    },
  };
}

export const pricingCatalog = buildCatalog<"TEMPORARY_CATALOG">(
  Object.fromEntries(availableProductIds.map((id) => [id, buildPlans[id]()] as const)),
);
export type Catalog<Source extends CatalogPricingSource = "TEMPORARY_CATALOG"> = ReturnType<typeof buildCatalog<Source>>;
export const { getAvailableProduct, getPricingProducts } = pricingCatalog;

export function getStartingTotal(product: PublicProduct) {
  const totals = product.variants.flatMap(({ offers }) => offers.map(({ totalCents }) => totalCents));
  return totals.length ? Math.min(...totals) : undefined;
}

const homepageOfferIds: Partial<Record<ProductId, readonly string[]>> = {
  datacenter: ["30.1000.1000"],
  ipv6: ["30.1", "30.7", "30.30"],
  isp: ["30.5", "30.10", "30.25"],
  dedicated: ["5", "10", "20", "50"],
};

export function getHomepageProducts(catalogProducts: readonly PublicProduct[] = getPricingProducts()) {
  return catalogProducts.flatMap((product) => {
    const { id } = product;
    const preferredIds = homepageOfferIds[id];
    const variant = product.variants.find(({ offers }) => offers.some(({ id }) => preferredIds?.includes(id)))
      ?? product.variants.find(({ offers }) => offers.length > 0);
    if (!variant) return [];
    const preferredOffers = variant.offers.filter(({ id }) => !preferredIds || preferredIds.includes(id));
    const selectedOffers = preferredOffers.length ? preferredOffers : variant.offers.slice(0, 3);
    const duration = variant.groups.find((group) => group.id === "duration");
    const packages = selectedOffers.map((offer) => ({
      id: offer.id,
      name: getOfferTitle(variant, offer) + (id === "datacenter" && duration ? ` · ${optionLabel(duration, offer)}` : ""),
      totalCents: offer.totalCents,
      rateBasis: offer.basis?.unit !== "day" ? offer.basis?.amount : undefined,
    }));
    const start = getStartingTotal(product);
    return {
      id, label: products[id].label, name: products[id].name, icon: products[id].icon, tone: products[id].tone,
      description: products[id].description, features: products[id].highlights,
      optionLabel: variant.groups.at(-1)?.label ?? "Package",
      unit: selectedOffers[0]?.basis?.unit,
      packages, defaultPackage: Math.max(0, selectedOffers.findIndex(({ id }) => id === variant.defaultOffer)),
      from: start === undefined ? "Unavailable" : `From ${formatTotal(start)}`,
      variant: variant.id,
    };
  });
}

export type HomepageProduct = ReturnType<typeof getHomepageProducts>[number];
