import "server-only";

import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { isOrderUuid } from "../orders/order-request";
import { validateFulfillmentSnapshot } from "./policy.server";

type PurchaseOutcome =
  | { status: "confirmed"; idempotencyKey: string; reference: string; costCents: number }
  | { status: "provisioning"; idempotencyKey: string; reference: string }
  | { status: "rejected"; idempotencyKey: string; reason?: "INSUFFICIENT_BALANCE" | "STOCK_UNAVAILABLE" | "SUPPLIER_REJECTED" }
  | { status: "unknown" };

// Rehearsal contract. A future live adapter must prove correlation and report
// uncertainty unless there is affirmative evidence of acceptance or rejection.
export type SupplierPurchaseGateway = {
  purchase(input: { idempotencyKey: string; maximumCostCents: number; request: Prisma.JsonValue }): Promise<PurchaseOutcome>;
  lookup(idempotencyKey: string, supplierReference: string | null): Promise<PurchaseOutcome>;
};

export async function prepareSupplierPurchase(database: PrismaClient, orderId: string, maximumCostCents: number) {
  if (!isOrderUuid(orderId) || !Number.isSafeInteger(maximumCostCents) || maximumCostCents < 1) {
    throw new Error("Invalid supplier purchase request.");
  }

  const fulfillment = await database.orderFulfillment.findFirst({
    where: { orderId, status: "COMPLETED", executionMode: "SIMULATED", order: { pricingSource: "CATPROXIES_LISTED_PRICE" } },
    select: { orderId: true, purchaseSnapshot: true, order: { select: { sellingPriceCents: true } } },
  });
  if (!fulfillment || maximumCostCents > fulfillment.order.sellingPriceCents) {
    throw new Error("Supplier purchase is ineligible for rehearsal.");
  }
  const requestSnapshot = validateFulfillmentSnapshot(fulfillment.purchaseSnapshot);
  await database.supplierPurchase.createMany({
    data: { orderId: fulfillment.orderId, idempotencyKey: `uniproxy-${fulfillment.orderId}`, maximumCostCents, requestSnapshot },
    skipDuplicates: true,
  });
  const purchase = await database.supplierPurchase.findUniqueOrThrow({ where: { orderId: fulfillment.orderId } });
  if (purchase.maximumCostCents !== maximumCostCents) throw new Error("Supplier purchase cost limit conflicts with the stored request.");
  return purchase;
}

async function recordOutcome(
  database: PrismaClient,
  purchase: { orderId: string; idempotencyKey: string; maximumCostCents: number },
  outcome: PurchaseOutcome,
) {
  let data: Prisma.SupplierPurchaseUpdateManyMutationInput = { status: "UNKNOWN" };
  let referenceFilter: Prisma.SupplierPurchaseWhereInput = { status: "DISPATCHING" };
  if (outcome.status !== "unknown" && outcome.idempotencyKey === purchase.idempotencyKey) {
    if (outcome.status === "rejected") {
      data = { status: "REJECTED", rejectionReason: outcome.reason ?? "SUPPLIER_REJECTED", resolvedAt: new Date() };
      referenceFilter = { status: { in: ["DISPATCHING", "UNKNOWN"] }, supplierReference: null };
    } else if (/^[A-Za-z0-9._:-]{1,128}$/.test(outcome.reference)) {
      data.supplierReference = outcome.reference;
      referenceFilter = { status: { in: ["DISPATCHING", "UNKNOWN"] }, supplierReference: null };
      if (outcome.status === "confirmed" && Number.isSafeInteger(outcome.costCents)
        && outcome.costCents > 0 && outcome.costCents <= purchase.maximumCostCents) {
        data = { ...data, status: "CONFIRMED", actualCostCents: outcome.costCents, resolvedAt: new Date() };
        referenceFilter = { status: { in: ["DISPATCHING", "UNKNOWN"] }, OR: [{ supplierReference: null }, { supplierReference: outcome.reference }] };
      }
    }
  }
  try {
    await database.supplierPurchase.updateMany({ where: { orderId: purchase.orderId, ...referenceFilter }, data });
  } catch (error) {
    if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "P2002") throw error;
    // A duplicate supplier reference cannot confirm a second purchase.
    await database.supplierPurchase.updateMany({ where: { orderId: purchase.orderId, status: "DISPATCHING" }, data: { status: "UNKNOWN" } });
  }
  return database.supplierPurchase.findUniqueOrThrow({ where: { orderId: purchase.orderId }, select: { status: true } });
}

export async function dispatchSupplierPurchase(database: PrismaClient, orderId: string, gateway: SupplierPurchaseGateway) {
  const claim = await database.supplierPurchase.updateMany({
    where: { orderId, status: "READY" }, data: { status: "DISPATCHING", dispatchStartedAt: new Date() },
  });
  if (!claim.count) return null;
  const purchase = await database.supplierPurchase.findUniqueOrThrow({ where: { orderId } });
  // The claim is committed before a request can leave the process.
  const outcome = await gateway.purchase({
    idempotencyKey: purchase.idempotencyKey, maximumCostCents: purchase.maximumCostCents, request: purchase.requestSnapshot,
  }).catch((): PurchaseOutcome => ({ status: "unknown" }));
  return recordOutcome(database, purchase, outcome);
}

export function recoverInterruptedSupplierPurchase(database: PrismaClient, orderId: string, now = new Date()) {
  const cutoff = new Date(now.getTime() - 5 * 60_000);
  return database.supplierPurchase.updateMany({
    where: { orderId, status: "DISPATCHING", dispatchStartedAt: { lte: cutoff } }, data: { status: "UNKNOWN" },
  });
}

export async function reconcileSupplierPurchase(database: PrismaClient, orderId: string, gateway: SupplierPurchaseGateway) {
  const purchase = await database.supplierPurchase.findFirst({ where: { orderId, status: "UNKNOWN" } });
  if (!purchase) return null;
  const outcome = await gateway.lookup(purchase.idempotencyKey, purchase.supplierReference).catch((): PurchaseOutcome => ({ status: "unknown" }));
  return recordOutcome(database, purchase, outcome);
}
