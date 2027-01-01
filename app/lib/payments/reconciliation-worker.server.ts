
import "server-only";

import type { PaymentEnvironment, PrismaClient } from "../../generated/prisma/client";

import {
  reconcilePayment, reconcileSandboxPayment,
} from "./reconciliation-store.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import { isNowPaymentsProductionProcessingEnabled, NowPaymentsError } from "./nowpayments.server";
import { isCustomerTesting } from "../customer-mode.server";

type BatchCursor = {
  receivedAt: Date;
  id: string;
};

type BatchOptions = {
  limit?: number;
  cursor?: BatchCursor;
};

const retryableProviderErrors = new Set(["timeout", "network", "rate_limit", "supplier_error", "invalid_response"]);
export async function scheduleProviderLookupRetry(
  database: PrismaClient, environment: PaymentEnvironment, source: "IPN" | "RECOVERY" | "RECONCILIATION",
  event: { id: string; retryCount: number }, error: unknown,
) {
  if (!(error instanceof NowPaymentsError) || (!retryableProviderErrors.has(error.code) && error.status !== 404)) return null;
  const retryCount = event.retryCount + 1;
  const exhausted = retryCount >= 6;
  const backoffSeconds = Math.max(error.code === "rate_limit" ? 120 : 30, 30 * 2 ** event.retryCount);
  const { count } = await database.paymentEvent.updateMany({
    where: { id: event.id, environment, source, processingStatus: "PENDING", retryCount: event.retryCount },
    data: exhausted ? {
      retryCount, retryAfter: null, processingStatus: "REVIEW_REQUIRED",
      reasonCode: "provider_lookup_retry_exhausted", processedAt: new Date(),
    } : { retryCount, retryAfter: new Date(Date.now() + backoffSeconds * 1000) },
  });
  return { review: count > 0 && exhausted, scheduled: count > 0 && !exhausted, throttled: error.code === "rate_limit" };
}

export function processSandboxReconciliationBatch(
  database: PrismaClient,
  options: BatchOptions = {},
  reconcile = reconcileSandboxPayment,
) {
  return processReconciliationBatch(database, "SANDBOX", options, reconcile);
}

export async function processReconciliationBatch(
  database: PrismaClient, environment: PaymentEnvironment, options: BatchOptions = {},
  reconcile = (db: PrismaClient, id: string) => reconcilePayment(db, id, environment),
) {
  const enabled = process.env.NOWPAYMENTS_ENABLED?.trim();

  if (enabled !== "true") {
    throw new NowPaymentsError("disabled");
  }

  if (environment === "SANDBOX"
    ? process.env.NOWPAYMENTS_ENVIRONMENT?.trim() !== "sandbox" || !isCustomerTesting()
    : !isNowPaymentsProductionProcessingEnabled()) {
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
      environment,
      source: environment === "SANDBOX" ? "IPN" : { in: ["IPN", "RECOVERY"] },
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
      source: true,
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
    blocked: false,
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
      try {
        if (environment === "PRODUCTION" && error instanceof PaymentPersistenceError && error.code === "conflict") {
          const { count } = await database.paymentEvent.updateMany({
            where: { id: event.id, environment, processingStatus: "PENDING" },
            data: { processingStatus: "REVIEW_REQUIRED", reasonCode: "provider_identity_conflict", processedAt: new Date() },
          });
          if (count) summary.reviewRequired++;
          continue;
        }
        const retry = await scheduleProviderLookupRetry(database, environment, event.source === "RECOVERY" ? "RECOVERY" : "IPN", event, error);
        if (retry) {
          if (retry.review) summary.reviewRequired++;
          if (retry.scheduled) summary.retryScheduled++;
          if (retry.throttled) { summary.throttled = true; break; }
          continue;
        }
      } catch {
        // Leave the event pending when retry persistence fails.
      }
      summary.failed++;
      summary.failedEventIds.push(event.id);
      if (error instanceof NowPaymentsError && (error.code === "authentication" || error.code === "configuration")) {
        summary.blocked = true;
        break;
      }
    }
  }

  const lastEvent = events[events.length - 1];

  return {
    ...summary,

    nextCursor:
      !summary.throttled && !summary.blocked && events.length === limit && lastEvent
        ? {
            receivedAt: lastEvent.receivedAt,
            id: lastEvent.id,
          }
        : null,
  };
}
