import "server-only";

import { eligibleOffers, formatTotal, getOfferTitle, meetsMinimum, optionLabel, priceWithMarkup } from "./pricing";
import { availableProductIds, isProductAvailable } from "./product-availability";
import { products, type ProductId } from "./products";
import { supplierSnapshot as source } from "./supplier-snapshot";
import type { ChoiceGroup, Extra, Offer, PublicProduct, Variant } from "./types";

const defaultMarkupPercent = 12;
const markupPercent = Number(process.env.PROXY_MARKUP_PERCENT?.trim() || defaultMarkupPercent);
if (!Number.isFinite(markupPercent) || markupPercent < 0 || markupPercent > 10_000) {
  throw new Error("PROXY_MARKUP_PERCENT must be a number between 0 and 10000.");
}

type CatalogOffer = {
  readonly offer: Offer;
  readonly supplierPackageId: string | null;
  readonly catalogBasePriceCents: number;
  readonly markupPercent: string;
  readonly pricingSource: "TEMPORARY_CATALOG";
};

type CatalogVariant = Omit<Variant, "offers"> & { offers: readonly CatalogOffer[] };

type CatalogRecord = CatalogOffer & {
  readonly productId: ProductId;
  readonly variantId: string;
  readonly packageId: string;
};

function sellingPrice(supplierCents: number) {
  return priceWithMarkup(supplierCents, markupPercent);
}

const periods = {
  1: "1 day", 7: "1 week", 30: "1 month", 60: "2 months", 90: "3 months",
} as const;
type Period = keyof typeof periods;
type Pack = readonly [quantity: number, supplierCents: number];

function durationGroup(days: readonly Period[], display: ChoiceGroup["display"]): ChoiceGroup {
  return {
    id: "duration", label: "Duration", display,
    options: days.map((amount) => ({ id: String(amount), label: periods[amount], amount })),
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

function makeOffer(choices: Readonly<Record<string, string>>, supplierCents: number, details?: Pick<Offer, "basis" | "extraFees" | "percentageTotals">): CatalogOffer {
  return {
    offer: { id: Object.values(choices).join("."), choices, totalCents: sellingPrice(supplierCents), ...details },
    supplierPackageId: null,
    catalogBasePriceCents: supplierCents,
    markupPercent: String(markupPercent),
    pricingSource: "TEMPORARY_CATALOG",
  };
}

type VariantOptions = Pick<Variant, "id" | "label" | "description" | "includes" | "defaultOffer" | "fixedTerm" | "fixedTermDays" | "note">;

function trafficVariant(packs: readonly Pack[], variant: VariantOptions): CatalogVariant {
  return {
    ...variant,
    heading: "Select your traffic package",
    groups: [{
      id: "traffic", label: "Traffic", display: "tiles",
      options: packs.map(([amount]) => ({ id: String(amount), label: `${amount.toLocaleString("en-US")} GB`, amount })),
    }],
    offers: packs.map(([amount, cents]) => makeOffer({ traffic: String(amount) }, cents, { basis: { amount, unit: "GB" } })),
  };
}

const datacenterExtras: readonly Extra[] = [
  { id: "concurrency", label: "High concurrency", description: "Increase the limit to 10 connections per IP.", kind: "percentage", amount: source.datacenter.addOnPercent, minimumIps: source.datacenter.highConcurrencyMinimum },
  { id: "priority", label: "High priority", description: "Priority routing for steadier connections.", kind: "percentage", amount: source.datacenter.addOnPercent },
  { id: "whitelist", label: "Extra whitelist slots", description: "Use three whitelisted IP addresses instead of one.", kind: "percentage", amount: source.datacenter.addOnPercent },
];

function datacenterVariant(): CatalogVariant {
  const days = [1, 7, 30] as const;
  const bandwidth = source.datacenter.bandwidth;
  const quantities = [...new Set(days.flatMap((duration) => source.datacenter.periods[duration].map(([ips]) => ips)))].sort((a, b) => a - b);
  const offers = days.flatMap((duration) => source.datacenter.periods[duration].flatMap(([ips, prices]) =>
    prices.flatMap((cents, index) => cents === null ? [] : [makeOffer(
      { duration: String(duration), bandwidth: String(bandwidth[index]), ips: String(ips) },
      cents,
      {
        basis: { amount: duration, unit: "day" },
        percentageTotals: [0, 1, 2, 3].map((count) => sellingPrice(cents * (100 + count * source.datacenter.addOnPercent) / 100)),
      },
    )])));

  return {
    id: "datacenter",
    label: "Datacenter",
    heading: "Build your datacenter plan",
    description: "15,000 IPs across five country pools on a 10 Gbps network.",
    groups: [
      durationGroup(days, "segment"),
      {
        id: "bandwidth", label: "Bandwidth", display: "tiles",
        options: [
          { id: "250", label: "250 GB", note: "Light use" },
          { id: "1000", label: "1 TB", note: "Everyday work" },
          { id: "5000", label: "5 TB", note: "High volume" },
          { id: "0", label: "Unlimited", note: "From 1,000 IPs" },
        ],
      },
      ipGroup(quantities, "quantity"),
    ],
    offers,
    defaultOffer: "30.1000.1000",
    extras: datacenterExtras,
    includes: ["10 Gbps network", "HTTP, SOCKS5 and UDP", "Username and password or IP binding", "Static or rotating per connection", "IP allocation by country"],
    note: "Split your IPs across the listed countries in the checkout preview.",
  };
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
    {
      id: "speed", label: "Unlimited", heading: "Pick your speed", description: "Unlimited traffic at a fixed speed.",
      groups: [
        { id: "speed", label: "Connection speed", display: "tiles", options: source.ipv6.speed.map(([amount]) => ({
          id: String(amount), amount, label: amount === 1000 ? "1 Gbps" : `${amount} Mbps`,
        })) },
        durationGroup([1, 7, 30], "tiles"),
      ],
      offers: source.ipv6.speed.flatMap(([speed, prices]) => ([1, 7, 30] as const).map((duration, index) =>
        makeOffer({ speed: String(speed), duration: String(duration) }, prices[index], { basis: { amount: duration, unit: "day" } }))),
      defaultOffer: "30.1",
      includes: ["Unlimited traffic", ...ipv6Includes],
      durationCards: true,
    },
    trafficVariant(source.ipv6.traffic, {
      id: "traffic", label: "Per GB", description: "IPv6 traffic packages for a 30-day term.",
      defaultOffer: "100", fixedTerm: "30 days", fixedTermDays: 30, includes: ipv6Includes,
    }),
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

export function buildCatalog(plansByProduct: Readonly<Partial<Record<ProductId, readonly CatalogVariant[]>>>) {
  const publicProducts = new Map<ProductId, PublicProduct>();
  const records = new Map<string, CatalogRecord>();

  for (const productId of Object.keys(plansByProduct) as ProductId[]) {
    const variants = (plansByProduct[productId] ?? []).map(({ offers, ...variant }) => {
      const publicOffers = offers.map((entry) => {
        const packageId = entry.offer.id;
        const key = catalogKey(productId, variant.id, packageId);
        if (records.has(key)) throw new Error(`Duplicate catalog package ${key}.`);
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

export type Catalog = ReturnType<typeof buildCatalog>;
export const pricingCatalog = buildCatalog(
  Object.fromEntries(availableProductIds.map((id) => [id, buildPlans[id]()] as const)),
);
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

export function getHomepageProducts() {
  return getPricingProducts().map((product) => {
    const { id, variants: [variant] } = product;
    const ids = homepageOfferIds[id];
    const selectedOffers = variant.offers.filter(({ id }) => !ids || ids.includes(id));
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
