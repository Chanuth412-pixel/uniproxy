
import "server-only";

import type { PrismaClient } from "../../generated/prisma/client";

import {
  reconcileSandboxPayment,
} from "./reconciliation-store.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import { NowPaymentsError } from "./nowpayments.server";
import { isCustomerTesting } from "../customer-mode.server";

type BatchCursor = {
  receivedAt: Date;
  id: string;
};

type BatchOptions = {
  limit?: number;
  cursor?: BatchCursor;
};

const retryableProviderErrors = new Set(["timeout", "network", "rate_limit", "supplier_error"]);
const maximumFailures = 6;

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

  if (environment !== "sandbox" || !isCustomerTesting()) {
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
      AND: [{ OR: [{ retryAfter: null }, { retryAfter: { lte: new Date() } }] }],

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
      retryCount: true,
    },
  });

  const summary = {
    scanned: events.length,
    recorded: 0,
    reviewRequired: 0,
    alreadyProcessed: 0,
    deferred: 0,
    retryScheduled: 0,
    throttled: false,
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
    } catch (error) {
      if (error instanceof NowPaymentsError && retryableProviderErrors.has(error.code)) {
        const retryCount = event.retryCount + 1;
        const exhausted = retryCount >= maximumFailures;
        const backoffSeconds = Math.max(error.code === "rate_limit" ? 120 : 30, 30 * 2 ** event.retryCount);
        try {
          const { count } = await database.paymentEvent.updateMany({
            where: { id: event.id, environment: "SANDBOX", source: "IPN", processingStatus: "PENDING", retryCount: event.retryCount },
            data: exhausted ? {
              retryCount, retryAfter: null, processingStatus: "REVIEW_REQUIRED",
              reasonCode: "provider_lookup_retry_exhausted", processedAt: new Date(),
            } : { retryCount, retryAfter: new Date(Date.now() + backoffSeconds * 1000) },
          });
          if (count && exhausted) summary.reviewRequired++;
          else if (count) summary.retryScheduled++;
        } catch {
          summary.failed++;
          summary.failedEventIds.push(event.id);
        }
        if (error.code === "rate_limit") { summary.throttled = true; break; }
        continue;
      }
      summary.failed++;
      summary.failedEventIds.push(event.id);
    }
  }

  const lastEvent = events[events.length - 1];

  return {
    ...summary,

    nextCursor:
      !summary.throttled && events.length === limit && lastEvent
        ? {
            receivedAt: lastEvent.receivedAt,
            id: lastEvent.id,
          }
        : null,
  };
}
