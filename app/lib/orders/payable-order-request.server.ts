
import "server-only";

import type { Catalog } from "../catalog/catalog.server";

import {
  getOfferTitle,
  meetsMinimum,
  optionLabel,
  priceWithMarkup,
} from "../catalog/pricing";

import {
  readOrderRequest,
  validateOrderSelection,
} from "./order-request";

const payableMarkupPercent = 12;

export function validatePayableOrderRequest(
  form: FormData,
  catalog: Catalog<"CATPROXIES_STORE">,
) {
  const request = readOrderRequest(form, "supplier");

  if ("error" in request) {
    return request;
  }

  // Initially support IPv6 checkout only.
  if (request.product !== "ipv6") {
    return {
      error: "Payable checkout currently supports IPv6 packages only.",
    };
  }

  if (request.selection.has("extra")) {
    return { error: "Invalid IPv6 package configuration." };
  }

  const validated = validateOrderSelection(
    request,
    catalog,
  );

  if (!validated.selection) {
    return {
      error: validated.error,
    };
  }

  const {
    selection: { variant, offer, quote },
    pricing,
    durationDays,
    bandwidthGb,
  } = validated;

  // Only accept supplier-backed packages.
  if (
    pricing.pricingSource !== "CATPROXIES_STORE" ||
    !pricing.supplierPackageId?.trim()
  ) {
    return {
      error: "Supplier pricing is unavailable.",
    };
  }

  // Validate the configured selling-price policy.
  if (
    pricing.markupPercent !== String(payableMarkupPercent) ||
    !Number.isInteger(pricing.catalogBasePriceCents) ||
    pricing.catalogBasePriceCents < 1 ||
    !meetsMinimum(quote.totalCents) ||
    quote.totalCents > 2_147_483_647 ||
    quote.totalCents !== priceWithMarkup(pricing.catalogBasePriceCents, payableMarkupPercent)
  ) {
    return {
      error: "This package has an invalid selling price.",
    };
  }

  // Require confirmation of the current price.
  if (
    request.selection.get("quoted") !==
    String(quote.totalCents)
  ) {
    return {
      error: "The quoted price has changed. Reopen checkout and confirm the current total.",
      priceChanged: true,
    };
  }

  const options = variant.groups.map((group) => ({
    id: group.id,
    label: group.label,
    selection: optionLabel(group, offer),
    value: offer.choices[group.id],
  }));

  const packageName =
    variant.id === "speed"
      ? `${optionLabel(variant.groups[0], offer)} Unlimited · ${getOfferTitle(variant, offer)}`
      : getOfferTitle(variant, offer);

  if (
    offer.id.length > 64 ||
    packageName.length > 120
  ) {
    return {
      error: "This package cannot be ordered.",
    };
  }

  const order = {
    productType: "IPV6",
    packageId: offer.id,
    packageName,
    supplierPackageId: pricing.supplierPackageId,

    configuration: {
      variantId: variant.id,
      variantName: variant.label,
      options,
    },

    durationDays,
    bandwidthGb,
    ipQuantity: null,
    countryAllocation: {},
    addOns: [],

    catalogBasePriceCents:
      pricing.catalogBasePriceCents,

    markupPercent: pricing.markupPercent,
    sellingPriceCents: quote.totalCents,
    currency: "USD",

    mode: "PAYABLE",
    status: "AWAITING_PAYMENT",
    paymentEnvironment: "SANDBOX",
    pricingSource: "CATPROXIES_LISTED_PRICE",
  } as const;

  return {
    request,
    order,
  };
}

export type PayableOrder = Extract<
  ReturnType<typeof validatePayableOrderRequest>,
  { order: unknown }
>["order"];
