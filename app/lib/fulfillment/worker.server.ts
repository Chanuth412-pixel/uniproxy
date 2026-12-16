import "server-only";

import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { simulateSupplierPurchase } from "./mock-supplier.server";
import { FulfillmentSnapshotError } from "./policy.server";
import { saveSimulatedProxyCredential } from "./proxy-credentials.server";

type QueuedJob = {
  orderId: string;
  executionMode: "SIMULATED";
  purchaseSnapshot: Prisma.JsonValue;
  deliverySuspendedAt: Date | null;
};

export async function processSimulatedFulfillmentBatch(
  database: PrismaClient,
  { limit = 20, signal }: { limit?: number; signal?: AbortSignal } = {},
) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError("Fulfillment batch size must be between 1 and 100.");
  }

  const totals = { completed: 0, reviewRequired: 0 };
  for (let index = 0; index < limit && !signal?.aborted; index++) {
    const result = await processNextSimulatedFulfillment(database);
    if (result.status === "empty") break;
    if (result.status === "completed") totals.completed++;
    else totals.reviewRequired++;
  }
  return totals;
}

export async function processNextSimulatedFulfillment(database: PrismaClient) {
  return database.$transaction(async (tx) => {
    // Claim and complete in one transaction so a disconnect releases the job.
    const [job] = await tx.$queryRaw<QueuedJob[]>`
      SELECT f."orderId", f."executionMode", f."purchaseSnapshot", p."deliverySuspendedAt"
      FROM "OrderFulfillment" f JOIN "Payment" p ON p."id" = f."paymentId"
      WHERE f."status" = 'QUEUED' AND f."executionMode" = 'SIMULATED'
      ORDER BY f."createdAt", f."orderId"
      LIMIT 1
      FOR UPDATE OF f SKIP LOCKED
    `;
    if (!job) return { status: "empty" as const };

    let simulatedReference: string | undefined;
    const failureCode = job.deliverySuspendedAt ? "PAYMENT_REFUNDED" : "INVALID_SNAPSHOT";
    if (!job.deliverySuspendedAt) {
      try {
        simulatedReference = simulateSupplierPurchase(job).supplierReference;
      } catch (error) {
        if (!(error instanceof FulfillmentSnapshotError)) throw error;
      }
    }

    const now = new Date();
    if (!simulatedReference) {
      await tx.orderFulfillment.update({
        where: { orderId: job.orderId },
        data: { status: "REVIEW_REQUIRED", failureCode, processedAt: now },
      });
      return { status: "review_required" as const, orderId: job.orderId };
    }

    await tx.orderFulfillment.update({
      where: { orderId: job.orderId },
      data: { status: "COMPLETED", simulatedReference, processedAt: now },
    });
    await saveSimulatedProxyCredential(tx, job.orderId, now);
    return { status: "completed" as const, orderId: job.orderId, simulatedReference };
  }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
}
