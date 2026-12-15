import "server-only";

import type {
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client";
import { saveSimulatedProxyCredential } from "./proxy-credentials.server";

import {
  simulateSupplierPurchase,
} from "./mock-supplier.server";

import {
  FulfillmentSnapshotError,
} from "./policy.server";

type QueuedJob = {
  orderId: string;
  executionMode: "SIMULATED";
  purchaseSnapshot: Prisma.JsonValue;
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

export async function processNextSimulatedFulfillment(
  database: PrismaClient,
) {
  return database.$transaction(async (tx) => {

    // Claim and complete in one transaction so a disconnect releases the job.
    // Keep this path local so a rollback can safely retry it.

    const jobs = await tx.$queryRaw<QueuedJob[]>`
      SELECT
        "orderId",
        "executionMode",
        "purchaseSnapshot"
      FROM "OrderFulfillment"
      WHERE "status" = 'QUEUED'
        AND "executionMode" = 'SIMULATED'
      ORDER BY "createdAt", "orderId"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;

    const job = jobs[0];

    if (!job) {
      return {
        status: "empty" as const,
      };
    }

    let simulatedReference: string;

    try {
      const result = simulateSupplierPurchase({
        orderId: job.orderId,
        executionMode: job.executionMode,
        purchaseSnapshot: job.purchaseSnapshot,
      });

      simulatedReference = result.supplierReference;

    } catch (error) {

      // Invalid snapshots require manual review.
      // Unexpected errors must roll back the transaction.

      if (!(error instanceof FulfillmentSnapshotError)) {
        throw error;
      }

      await tx.orderFulfillment.update({
        where: {
          orderId: job.orderId,
        },
        data: {
          status: "REVIEW_REQUIRED",
          failureCode: "INVALID_SNAPSHOT",
          processedAt: new Date(),
        },
      });

      return {
        status: "review_required" as const,
        orderId: job.orderId,
      };
    }

    // Persist the simulated purchase result.

    const now = new Date();
    await tx.orderFulfillment.update({
      where: {
        orderId: job.orderId,
      },
      data: {
        status: "COMPLETED",
        simulatedReference,
        processedAt: now,
      },
    });

    await saveSimulatedProxyCredential(tx, job.orderId, now);
    return {
      status: "completed" as const,
      orderId: job.orderId,
      simulatedReference,
    };

  }, {
    isolationLevel: "ReadCommitted",
    timeout: 10000,
  });
}
