import type { Choice, ChoiceGroup, Extra, Offer, PriceUnit, Variant } from "./types";

export const minimumSellingCents = 1_000;
export const defaultMarkupPercent = 12;

export function priceWithMarkup(supplierCents: number, markupPercent: number): number {
  return Math.round(supplierCents * (100 + markupPercent) / 100);
}

export function sellingPrice(supplierCents: number): number {
  return priceWithMarkup(supplierCents, defaultMarkupPercent);
}

export function meetsMinimum(totalCents: number): boolean {
  return totalCents >= minimumSellingCents;
}

export function eligibleOffers(offers: readonly Offer[]): Offer[] {
  return offers.filter(({ totalCents }) => meetsMinimum(totalCents));
}

const totalFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const rateFormat = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 5,
});

export function formatTotal(cents: number): string {
  return totalFormat.format(cents / 100);
}

export function formatRate(cents: number, quantity: number, unit?: PriceUnit): string {
  return unit === "day" ? formatTotal(Math.round(cents / quantity)) : rateFormat.format(cents / (100 * quantity));
}

export function getOfferChoices(variant: Variant, selected: Offer, groupIndex: number): Choice[] {
  const group = variant.groups[groupIndex];
  const prior = variant.groups.slice(0, groupIndex);
  const ids = new Set(variant.offers.filter((offer) => prior.every(({ id }) => offer.choices[id] === selected.choices[id]))
    .map((offer) => offer.choices[group.id]));
  return group.options.filter(({ id }) => ids.has(id));
}

export function selectOffer(variant: Variant, selected: Offer, groupIndex: number, choiceId: string): Offer {
  const group = variant.groups[groupIndex];
  const prior = variant.groups.slice(0, groupIndex);
  const later = variant.groups.slice(groupIndex + 1);
  const matches = variant.offers.filter((offer) =>
    offer.choices[group.id] === choiceId && prior.every(({ id }) => offer.choices[id] === selected.choices[id]));

  function preference(offer: Offer) {
    return later.reduce((score, { id }) => score * 2 + Number(offer.choices[id] === selected.choices[id]), 0);
  }

  return matches.reduce((best, offer) => preference(offer) > preference(best) ? offer : best, matches[0]) ?? selected;
}

export function optionLabel(group: ChoiceGroup, offer: Offer): string {
  return group.options.find(({ id }) => id === offer.choices[group.id])?.label ?? "";
}

export function getExtraAmount(offer: Offer, extra: Extra): number {
  return offer.extraFees?.[extra.id] ?? extra.amount;
}

export function calculateQuote(offer: Offer, variant: Variant, selections: Readonly<Record<string, number>>) {
  const ipCount = Number(offer.choices.ips ?? 0);
  const extras = (variant.extras ?? []).flatMap((extra) => {
    const count = selections[extra.id] ?? 0;
    if (!Number.isInteger(count) || count < 1 || count > (extra.maximum ?? 1) || ipCount < (extra.minimumIps ?? 0)) return [];
    return [{ extra, count }];
  });
  const percentCount = extras.filter(({ extra }) => extra.kind === "percentage").length;
  const subtotal = offer.percentageTotals?.[percentCount] ?? offer.totalCents;
  const totalCents = extras.reduce((total, { extra, count }) => {
    const amount = getExtraAmount(offer, extra);
    if (extra.kind === "per-ip") return total + amount * ipCount;
    if (extra.kind === "quantity") return total + amount * count;
    return total;
  }, subtotal);
  return { totalCents, extras };
}

export function normalizeExtraSelections(offer: Offer, variant: Variant, selections: Readonly<Record<string, number>>) {
  const { extras } = calculateQuote(offer, variant, selections);
  return Object.fromEntries(extras.map(({ extra, count }) => [extra.id, count]));
}

export function getOfferTitle(variant: Variant, offer: Offer) {
  const group = variant.groups.find(({ id }) => id === "ips" || id === "traffic")
    ?? variant.groups.find(({ id }) => id === "duration")
    ?? variant.groups[0];
  return group ? optionLabel(group, offer) : variant.label;
}
