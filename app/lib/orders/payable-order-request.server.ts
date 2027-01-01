
import "server-only";

import type { Catalog } from "../catalog/catalog.server";
import type { PaymentEnvironment } from "../../generated/prisma/client";

import { meetsMinimum, priceWithMarkup } from "../catalog/pricing";
import { getCatProxiesListedPriceBasisCents } from "../supplier/catalog-mapping.server";

import {
  readOrderRequest,
  validateOrderSelection,
} from "./order-request";

const payableMarkupPercent = 12;

export function validatePayableOrderRequest(
  form: FormData,
  catalog: Catalog<"CATPROXIES_STORE">,
  environment: PaymentEnvironment = "SANDBOX",
) {
  const request = readOrderRequest(form, "supplier");

  if ("error" in request) {
    return request;
  }

  if (request.product === "ipv6" && request.selection.has("extra")) {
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

  const { pricing, order } = validated;
  const { catalogBasePriceCents, sellingPriceCents, addOns } = order;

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
    !Number.isSafeInteger(catalogBasePriceCents) ||
    catalogBasePriceCents < 1 ||
    catalogBasePriceCents > 2_147_483_647 ||
    !meetsMinimum(sellingPriceCents) ||
    sellingPriceCents > 2_147_483_647 ||
    addOns.length > 3 ||
    sellingPriceCents !== priceWithMarkup(
      getCatProxiesListedPriceBasisCents(catalogBasePriceCents / 100, addOns.length),
      payableMarkupPercent,
    )
  ) {
    return {
      error: "This package has an invalid selling price.",
    };
  }

  // Require confirmation of the current price.
  if (
    request.selection.get("quoted") !==
    String(sellingPriceCents)
  ) {
    return {
      error: "The quoted price has changed. Reopen checkout and confirm the current total.",
      priceChanged: true,
    };
  }

  if (
    order.packageId.length > 64 ||
    order.packageName.length > 120
  ) {
    return {
      error: "This package cannot be ordered.",
    };
  }

  return {
    request,
    order: {
      ...order,
      supplierPackageId: pricing.supplierPackageId,
      mode: "PAYABLE",
      status: "AWAITING_PAYMENT",
      paymentEnvironment: environment,
      pricingSource: "CATPROXIES_LISTED_PRICE",
    } as const,
  };
}

export type PayableOrder = Extract<
  ReturnType<typeof validatePayableOrderRequest>,
  { order: unknown }
>["order"];
