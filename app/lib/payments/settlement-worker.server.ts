
import "server-only";

import { isCustomerTesting } from "../customer-mode.server";

import type {
  PrismaClient,
} from "../../generated/prisma/client";

import {
  settleSandboxPayment,
} from "./settlement.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import {
  NowPaymentsError,
} from "./nowpayments.server";

type BatchCursor = {
  receivedAt: Date;
  id: string;
};

type BatchOptions = {
  limit?: number;
  cursor?: BatchCursor;
};

export async function processSandboxSettlementBatch(
  database: PrismaClient,
  options: BatchOptions = {},
  settle = settleSandboxPayment,
) {
  const enabled =
    process.env.NOWPAYMENTS_ENABLED?.trim();

  const environment =
    process.env.NOWPAYMENTS_ENVIRONMENT?.trim();

  // Prevent disabled or production payment processing.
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

  // Retrieve only potential settlement candidates.
  const events = await database.paymentEvent.findMany({
    where: {
      environment: "SANDBOX",
      source: "RECONCILIATION",
      processingStatus: "PENDING",

      payload: {
        path: ["payment_status"],
        equals: "finished",
      },

      providerPayment: {
        is: {
          environment: "SANDBOX",

          attempt: {
            environment: "SANDBOX",
            creationStatus: "CREATED",

            payment: {
              environment: "SANDBOX",
              purpose: "ORDER_PAYMENT",
              status: "PENDING",

              order: {
                is: {
                  mode: "PAYABLE",
                  status: "AWAITING_PAYMENT",
                  paymentEnvironment: "SANDBOX",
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
    },
  });

  const summary = {
    scanned: events.length,
    settled: 0,
    alreadySettled: 0,
    reviewRequired: 0,
    deferred: 0,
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
            where: { id: event.id, environment: "SANDBOX", source: "RECONCILIATION", processingStatus: "PENDING" },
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
    } catch {
      // A failed settlement must not stop the batch.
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
