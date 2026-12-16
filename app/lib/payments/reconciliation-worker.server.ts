
import "server-only";

import type { PrismaClient } from "../../generated/prisma/client";

import {
  reconcileSandboxPayment,
} from "./reconciliation-store.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import { NowPaymentsError } from "./nowpayments.server";

type BatchCursor = {
  receivedAt: Date;
  id: string;
};

type BatchOptions = {
  limit?: number;
  cursor?: BatchCursor;
};

export async function processSandboxReconciliationBatch(
  database: PrismaClient,
  options: BatchOptions = {},
  reconcile = reconcileSandboxPayment,
) {
  const enabled =
    process.env.NOWPAYMENTS_ENABLED?.trim();

  const environment =
    process.env.NOWPAYMENTS_ENVIRONMENT?.trim() ||
    "sandbox";

  if (enabled !== "true") {
    throw new NowPaymentsError("disabled");
  }

  if (environment !== "sandbox") {
    throw new NowPaymentsError("configuration");
  }

  const limit = options.limit ?? 20;
  const cursor = options.cursor;

  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new PaymentPersistenceError("invalid_input");
  }

  // Retrieve pending callbacks, oldest first.
  const events = await database.paymentEvent.findMany({
    where: {
      environment: "SANDBOX",
      source: "IPN",
      processingStatus: "PENDING",

      ...(cursor
        ? {
            OR: [
              {
                receivedAt: {
                  gt: cursor.receivedAt,
                },
              },
              {
                receivedAt: cursor.receivedAt,
                id: { gt: cursor.id },
              },
            ],
          }
        : {}),
    },

    orderBy: [
      { receivedAt: "asc" },
      { id: "asc" },
    ],

    take: limit,

    select: {
      id: true,
      receivedAt: true,
    },
  });

  const summary = {
    scanned: events.length,
    recorded: 0,
    reviewRequired: 0,
    alreadyProcessed: 0,
    deferred: 0,
    failed: 0,
    failedEventIds: [] as string[],
  };

  // Process events sequentially.
  for (const event of events) {
    try {
      const result = await reconcile(
        database,
        event.id,
      );

      switch (result.status) {
        case "recorded":
          summary.recorded++;
          break;

        case "review_required":
          summary.reviewRequired++;
          break;

        case "already_processed":
          summary.alreadyProcessed++;
          break;
        case "deferred":
          summary.deferred++;
          break;
      }
    } catch {
      // One failed event must not stop the entire batch.
      summary.failed++;
      summary.failedEventIds.push(event.id);
    }
  }

  const lastEvent = events[events.length - 1];

  return {
    ...summary,

    nextCursor:
      events.length === limit && lastEvent
        ? {
            receivedAt: lastEvent.receivedAt,
            id: lastEvent.id,
          }
        : null,
  };
}
