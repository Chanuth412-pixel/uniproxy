import { randomUUID } from "node:crypto";
import type { createDatabaseClient } from "../../../prisma/client";
import { isOrderUuid, type TestOrder } from "./order-request";
import type { PayableOrder } from "./payable-order-request.server";

type Database = Pick<ReturnType<typeof createDatabaseClient>, "order">;
type OrderSubmission = { idempotencyKey: string; requestFingerprint: string };
type OrderReceipt = { id: string } | { error: string };
export type OrderHistorySearch = { after?: string | string[]; before?: string | string[] };

const orderPageSize = 20;

const orderSummary = {
  id: true, reference: true, productType: true, packageName: true, createdAt: true,
  sellingPriceCents: true, currency: true, status: true,
} as const;

function orderReadFailed(): never {
  throw new Error("Orders are temporarily unavailable. Try again shortly.");
}

export async function findOrderSubmission(
  database: Database, customerId: string, submission: OrderSubmission, payableOrder?: PayableOrder,
): Promise<OrderReceipt | null> {
  const prior = await database.order.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey: submission.idempotencyKey } },
    select: {
      id: true, requestFingerprint: true, mode: true, supplierPackageId: true, paymentEnvironment: true,
      catalogBasePriceCents: true, markupPercent: true, sellingPriceCents: true, currency: true, pricingSource: true,
    },
  });
  if (!prior) return null;

  const matchesOrder = payableOrder
    ? prior.mode === payableOrder.mode
      && prior.supplierPackageId === payableOrder.supplierPackageId
      && prior.paymentEnvironment === payableOrder.paymentEnvironment
      && prior.catalogBasePriceCents === payableOrder.catalogBasePriceCents
      && prior.markupPercent.equals(payableOrder.markupPercent)
      && prior.sellingPriceCents === payableOrder.sellingPriceCents
      && prior.currency === payableOrder.currency
      && prior.pricingSource === payableOrder.pricingSource
    : prior.mode === "TEST";
  if (matchesOrder && prior.requestFingerprint === submission.requestFingerprint) return { id: prior.id };

  return { error: payableOrder
    ? "This checkout has already been submitted with different order details. Reopen the checkout preview to place another order."
    : "This checkout has already been submitted with different options. Reopen the checkout preview to place another test order." };
}

async function saveOrder(database: Database, customerId: string, submission: OrderSubmission, order: TestOrder | PayableOrder): Promise<OrderReceipt> {
  const id = randomUUID();
  // PostgreSQL waits on a concurrent insert for the same customer and key.
  const { count } = await database.order.createMany({
    data: {
      ...order, id, reference: `UP-${id.replaceAll("-", "").toUpperCase()}`, customerId,
      idempotencyKey: submission.idempotencyKey, requestFingerprint: submission.requestFingerprint,
    },
    skipDuplicates: true,
  });
  if (count === 1) return { id };

  const result = await findOrderSubmission(database, customerId, submission, order.status === "TEST" ? undefined : order);
  if (!result) throw new Error("Order insert did not produce a receipt.");
  return result;
}

export function saveTestOrder(database: Database, customerId: string, submission: OrderSubmission, order: TestOrder) {
  return saveOrder(database, customerId, submission, order);
}

export function savePayableOrder(database: Database, customerId: string, submission: OrderSubmission, order: PayableOrder) {
  return saveOrder(database, customerId, submission, order);
}

export function listCustomerOrders(database: Database, customerId: string, limit?: number) {
  return database.order.findMany({
    where: { customerId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: orderSummary,
    take: limit,
  }).catch(orderReadFailed);
}

export async function summarizeCustomerOrders(database: Database, customerId: string) {
  const groups = await database.order.groupBy({ by: ["status"], where: { customerId }, _count: { _all: true } })
    .catch(orderReadFailed);
  const count = (status: (typeof groups)[number]["status"]) => groups.find((group) => group.status === status)?._count._all ?? 0;
  return {
    total: groups.reduce((sum, group) => sum + group._count._all, 0),
    test: count("TEST"),
    awaitingPayment: count("AWAITING_PAYMENT"),
  };
}

export async function listCustomerOrderPage(database: Database, customerId: string, { after, before }: OrderHistorySearch) {
  if (after !== undefined && before !== undefined) return null;

  const cursorId = before ?? after;
  let anchor: { id: string; createdAt: Date } | null = null;
  if (cursorId !== undefined) {
    if (!isOrderUuid(cursorId)) return null;
    anchor = await database.order.findFirst({ where: { customerId, id: cursorId }, select: { id: true, createdAt: true } })
      .catch(orderReadFailed);
    if (!anchor) return null;
  }

  const newer = before !== undefined;
  const direction = newer ? "asc" : "desc";
  const comparison = newer ? "gt" : "lt";
  const rows = await database.order.findMany({
    where: {
      customerId,
      ...(anchor && {
        // Bound the index scan by date, then compare IDs within that timestamp.
        createdAt: newer ? { gte: anchor.createdAt } : { lte: anchor.createdAt },
        OR: [
          { createdAt: { [comparison]: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { [comparison]: anchor.id } },
        ],
      }),
    },
    orderBy: [{ createdAt: direction }, { id: direction }],
    select: orderSummary,
    take: orderPageSize + 1,
  }).catch(orderReadFailed);
  if (anchor && rows.length === 0) return null;

  const hasMore = rows.length > orderPageSize;
  const orders = rows.slice(0, orderPageSize);
  if (newer) orders.reverse();

  return {
    orders,
    newerCursor: (newer ? hasMore : Boolean(anchor)) ? orders[0]?.id : undefined,
    olderCursor: (newer ? Boolean(anchor) : hasMore) ? orders.at(-1)?.id : undefined,
  };
}

export async function findCustomerOrder(database: Database, customerId: string, id: string) {
  if (!isOrderUuid(id)) return null;
  return database.order.findFirst({
    where: { id, customerId },
    select: {
      ...orderSummary, packageId: true, configuration: true, durationDays: true, bandwidthGb: true,
      ipQuantity: true, countryAllocation: true, addOns: true, pricingSource: true,
      fulfillment: { select: { status: true, proxyCredential: { select: { expiresAt: true } } } },
      payment: { select: { deliverySuspendedAt: true } },
    },
  }).catch(orderReadFailed);
}
