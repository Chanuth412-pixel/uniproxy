import "server-only";

import { ipv6TrafficTermDays } from "../catalog/catalog.server";
import { priceWithMarkup } from "../catalog/pricing";
import { supplierSnapshot } from "../catalog/supplier-snapshot";
import {
  getCatProxiesListedPriceBasisCents,
} from "../supplier/catalog-mapping.server";

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function positiveInteger(
  value: unknown,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 2_147_483_647
  );
}

function nonnegativeInteger(
  value: unknown,
): value is number {
  return value === 0 || positiveInteger(value);
}

function nonemptyString(
  value: unknown,
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

export class FulfillmentSnapshotError extends Error {
  constructor() {
    super("Invalid fulfillment snapshot");
    this.name = "FulfillmentSnapshotError";
  }
}

function invalid(): never {
  throw new FulfillmentSnapshotError();
}

export function validateFulfillmentSnapshot(
  snapshot: unknown,
) {
  if (!isRecord(snapshot)) invalid();

  const {
    supplierPackageId,
    packageId,
    productType,
    configuration,
    durationDays,
    bandwidthGb,
    ipQuantity,
    countryAllocation,
    addOns,
    catalogBasePriceCents,
    markupPercent,
    sellingPriceCents,
    currency,
    pricingSource,
  } = snapshot;

  // Accept supplier-backed orders only.

  if (
    !nonemptyString(supplierPackageId) ||
    !nonemptyString(packageId) ||
    packageId.length > 64 ||
    pricingSource !== "CATPROXIES_LISTED_PRICE" ||
    currency !== "USD" ||
    markupPercent !== "12" ||
    !positiveInteger(catalogBasePriceCents) ||
    !positiveInteger(sellingPriceCents) ||
    sellingPriceCents < 1000 ||
    !positiveInteger(durationDays) ||
    !nonnegativeInteger(bandwidthGb) ||
    !isRecord(configuration) ||
    !isRecord(countryAllocation) ||
    !Array.isArray(addOns) ||
    addOns.length > 3
  ) {
    invalid();
  }

  const allocation: Record<string, number> = {};

  for (const [country, quantity] of Object.entries(
    countryAllocation,
  )) {
    if (
      !/^[A-Z]{2}$/.test(country) ||
      !positiveInteger(quantity) ||
      quantity > 999999
    ) {
      invalid();
    }

    allocation[country] = quantity;
  }

  const addOnIds: string[] = [];

  for (const addOn of addOns) {
    if (
      !isRecord(addOn) ||
      (addOn.id !== "priority" && addOn.id !== "concurrency" && addOn.id !== "whitelist") ||
      addOn.count !== 1 ||
      addOn.percent !== 25 ||
      addOnIds.includes(addOn.id)
    ) {
      invalid();
    }

    addOnIds.push(addOn.id);
  }

  const expectedPrice = priceWithMarkup(
    getCatProxiesListedPriceBasisCents(
      catalogBasePriceCents / 100,
      addOnIds.length,
    ),
    12,
  );

  if (sellingPriceCents !== expectedPrice) {
    invalid();
  }

  const variantId = configuration.variantId;

  // Datacenter orders.

  if (productType === "DATACENTER") {
    if (
      variantId !== "datacenter" ||
      ![1, 7, 30].includes(durationDays) ||
      !positiveInteger(ipQuantity) ||
      (addOnIds.includes("concurrency") && ipQuantity < supplierSnapshot.datacenter.highConcurrencyMinimum) ||
      Object.values(allocation).reduce(
        (sum, count) => sum + count,
        0,
      ) !== ipQuantity ||
      packageId !==
        `${durationDays}.${bandwidthGb}.${ipQuantity}`
    ) {
      invalid();
    }

    return {
      supplierPackageId,
      packageId,
      productType,
      variantId,
      durationDays,
      bandwidthGb,
      ipQuantity,
      countryAllocation: allocation,
      addOnIds: addOnIds.sort(),
      speedMbps: null,
    };
  }

  // IPv6 orders do not support IP allocations or add-ons.

  if (
    productType !== "IPV6" ||
    ipQuantity !== null ||
    Object.keys(allocation).length !== 0 ||
    addOnIds.length !== 0
  ) {
    invalid();
  }

  // IPv6 traffic-based packages.

  if (variantId === "traffic") {
    if (
      !positiveInteger(bandwidthGb) ||
      durationDays !== ipv6TrafficTermDays ||
      packageId !== String(bandwidthGb)
    ) {
      invalid();
    }

    return {
      supplierPackageId,
      packageId,
      productType,
      variantId,
      durationDays,
      bandwidthGb,
      ipQuantity: null,
      countryAllocation: allocation,
      addOnIds,
      speedMbps: null,
    };
  }

  // IPv6 speed-based unlimited packages.

  if (
    variantId !== "speed" ||
    bandwidthGb !== 0 ||
    !Array.isArray(configuration.options)
  ) {
    invalid();
  }

  const speedOption = configuration.options.find(
    (option: unknown) =>
      isRecord(option) && option.id === "speed",
  );

  if (!isRecord(speedOption)) invalid();

  const rawSpeed = speedOption.value;

  if (
    typeof rawSpeed !== "number" &&
    (
      typeof rawSpeed !== "string" ||
      !/^\d+$/.test(rawSpeed)
    )
  ) {
    invalid();
  }

  const speedMbps = Number(rawSpeed);

  if (
    !positiveInteger(speedMbps) ||
    packageId !== `${speedMbps}.${durationDays}`
  ) {
    invalid();
  }

  return {
    supplierPackageId,
    packageId,
    productType,
    variantId,
    durationDays,
    bandwidthGb,
    ipQuantity: null,
    countryAllocation: allocation,
    addOnIds,
    speedMbps,
  };
}

export type FulfillmentPurchase =
  ReturnType<typeof validateFulfillmentSnapshot>;
