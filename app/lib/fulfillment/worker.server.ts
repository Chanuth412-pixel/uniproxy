import "server-only";

import type {
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client";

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

    await tx.orderFulfillment.update({
      where: {
        orderId: job.orderId,
      },
      data: {
        status: "COMPLETED",
        simulatedReference,
        processedAt: new Date(),
      },
    });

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
