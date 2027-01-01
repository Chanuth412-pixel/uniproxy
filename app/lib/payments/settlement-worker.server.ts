
import "server-only";

import { isCustomerTesting } from "../customer-mode.server";

import type { PaymentEnvironment, PrismaClient } from "../../generated/prisma/client";

import {
  settlePayment, settleSandboxPayment,
} from "./settlement.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import {
  isNowPaymentsProductionProcessingEnabled, NowPaymentsError,
} from "./nowpayments.server";
import { scheduleProviderLookupRetry } from "./reconciliation-worker.server";

type BatchCursor = {
  receivedAt: Date;
  id: string;
};

type BatchOptions = {
  limit?: number;
  cursor?: BatchCursor;
};

export function processSandboxSettlementBatch(
  database: PrismaClient,
  options: BatchOptions = {},
  settle = settleSandboxPayment,
) {
  return processSettlementBatch(database, "SANDBOX", options, settle);
}

export async function processSettlementBatch(
  database: PrismaClient, environment: PaymentEnvironment, options: BatchOptions = {},
  settle = (db: PrismaClient, id: string) => settlePayment(db, id, environment),
) {
  const enabled =
    process.env.NOWPAYMENTS_ENABLED?.trim();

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

  // Retrieve only potential settlement candidates.
  const events = await database.paymentEvent.findMany({
    where: {
      environment,
      source: "RECONCILIATION",
      processingStatus: "PENDING",
      AND: [{ OR: [{ retryAfter: null }, { retryAfter: { lte: new Date() } }] }],

      payload: {
        path: ["payment_status"],
        equals: "finished",
      },

      providerPayment: {
        is: {
          environment,

          attempt: {
            environment,
            creationStatus: "CREATED",

            payment: {
              environment,
              purpose: "ORDER_PAYMENT",
              status: environment === "SANDBOX" ? "PENDING" : { in: ["PENDING", "SUCCEEDED"] },

              order: {
                is: {
                  mode: "PAYABLE",
                  status: environment === "SANDBOX" ? "AWAITING_PAYMENT" : { in: ["AWAITING_PAYMENT", "PAID"] },
                  paymentEnvironment: environment,
                },
              },
            },
          },
        },
      },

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
    settled: 0,
    alreadySettled: 0,
    reviewRequired: 0,
    deferred: 0,
    retryScheduled: 0,
    throttled: false,
    blocked: false,
    failed: 0,
    failedEventIds: [] as string[],
    reviewEventIds: [] as string[],
  };

  for (const event of events) {
    try {
      const result = await settle(
        database,
        event.id,
      );

      switch (result.status) {
        case "settled":
          summary.settled++;
          break;

        case "already_settled":
          summary.alreadySettled++;
          break;

        case "review_required":
        case "unpaid": {
          const { count } = await database.paymentEvent.updateMany({
            where: { id: event.id, environment, source: "RECONCILIATION", processingStatus: "PENDING" },
            data: { processingStatus: "REVIEW_REQUIRED", reasonCode: result.reason, processedAt: new Date() },
          });
          if (count) {
            summary.reviewRequired++;
            summary.reviewEventIds.push(event.id);
          } else summary.deferred++;
          break;
        }

        default:
          summary.deferred++;
          break;
      }
    } catch (error) {
      try {
        const retry = await scheduleProviderLookupRetry(database, environment, "RECONCILIATION", event, error);
        if (retry) {
          if (retry.review) {
            summary.reviewRequired++;
            summary.reviewEventIds.push(event.id);
          }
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
