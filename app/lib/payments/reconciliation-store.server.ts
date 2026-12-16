
import "server-only";

import { createHash } from "node:crypto";

import type {
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client";

import {
  inspectSandboxPayment,
} from "./reconciliation.server";

import {
  canonicalizePaymentPayload,
} from "./ipn-signature.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

export async function reconcileSandboxPayment(
  database: PrismaClient,
  eventId: string,
) {
  // Contact NOWPayments before opening a database transaction.
  const result = await inspectSandboxPayment(
    database,
    eventId,
  );

  return database.$transaction(async (transaction) => {
    // Prevent simultaneous processing of the same event.
    const rows = await transaction.$queryRaw<
      { id: string }[]
    >`
      SELECT "id"
      FROM "PaymentEvent"
      WHERE "id" = ${eventId}::uuid
        AND "environment" = 'SANDBOX'
        AND "source" = 'IPN'
      FOR UPDATE
    `;

    if (rows.length !== 1) {
      throw new PaymentPersistenceError("forbidden");
    }

    const event =
      await transaction.paymentEvent.findUniqueOrThrow({
        where: { id: eventId },
      });

    if (event.processingStatus === "PROCESSED") {
      return {
        status: "already_processed" as const,
      };
    }

    if (result.status === "deferred") return result;

    // Save mismatches for further investigation.
    if (result.status === "review_required") {
      await transaction.paymentEvent.update({
        where: { id: eventId },
        data: {
          processingStatus: "REVIEW_REQUIRED",
          reasonCode: result.reason,
          processedAt: new Date(),
        },
      });

      return result;
    }

    const observation = result.observation;

    // Create a JSON-compatible copy of the provider response.
    const payload = JSON.parse(
      JSON.stringify(observation),
    ) as Prisma.InputJsonObject;

    const canonicalPayload =
      canonicalizePaymentPayload(payload);

    if (canonicalPayload === undefined) {
      throw new PaymentPersistenceError("invalid_input");
    }

    const payloadHash = createHash("sha256")
      .update(canonicalPayload)
      .digest("hex");

    // Save the provider payment if it does not exist.
    await transaction.providerPayment.createMany({
      data: {
        attemptId: result.attemptId,
        environment: "SANDBOX",
        providerPaymentId: result.providerPaymentId,
        providerStatus: observation.payment_status,
        verificationStatus: "PENDING",
        amountSnapshot: payload,

        purchaseId:
          observation.purchase_id == null
            ? null
            : String(observation.purchase_id),
      },

      skipDuplicates: true,
    });

    const providerPayment =
      await transaction.providerPayment.findUniqueOrThrow({
        where: {
          environment_providerPaymentId: {
            environment: "SANDBOX",
            providerPaymentId: result.providerPaymentId,
          },
        },
      });

    // Prevent one provider payment from being associated
    // with a different local invoice attempt.
    if (
      providerPayment.attemptId !== result.attemptId ||
      (
        event.providerPaymentRecordId !== null &&
        event.providerPaymentRecordId !== providerPayment.id
      )
    ) {
      throw new PaymentPersistenceError("conflict");
    }

    const payment = await transaction.payment.findUniqueOrThrow({
      where: { id: result.paymentId },
      select: { status: true, settlementEvent: { select: { providerPaymentId: true } } },
    });
    const latePayment = payment.status === "SUCCEEDED" && payment.settlementEvent?.providerPaymentId !== result.providerPaymentId;
    const assessment = observation.payment_status === "refunded" ? "refunded_payment"
      : observation.payment_status === "partially_paid" ? "partial_payment"
      : latePayment ? "additional_payment_after_settlement" : null;

    // Preserve every verified provider observation and surface exceptional ones for review.
    await transaction.paymentEvent.createMany({
      data: {
        environment: "SANDBOX",
        providerPaymentRecordId: providerPayment.id,
        providerPaymentId: result.providerPaymentId,
        providerInvoiceId: String(observation.invoice_id),
        attemptReference: observation.order_id,

        source: "RECONCILIATION",
        payloadHash,
        payload,

        processingStatus: assessment ? "REVIEW_REQUIRED" : observation.payment_status === "finished" ? "PENDING" : "PROCESSED",
        reasonCode: assessment,
        processedAt: assessment || observation.payment_status !== "finished" ? new Date() : null,
      },

      skipDuplicates: true,
    });

    const evidence =
      await transaction.paymentEvent.findUniqueOrThrow({
        where: {
          environment_source_payloadHash: {
            environment: "SANDBOX",
            source: "RECONCILIATION",
            payloadHash,
          },
        },
      });

    if (
      evidence.providerPaymentRecordId !== providerPayment.id ||
      evidence.providerPaymentId !== result.providerPaymentId
    ) {
      throw new PaymentPersistenceError("conflict");
    }

    if (observation.payment_status === "refunded") {
      // Write the same payment row settlement writes. A concurrent settlement must
      // either observe the refund or serialize before this suspension.
      await transaction.$executeRaw`
        UPDATE "Payment" p SET "updatedAt" = CURRENT_TIMESTAMP,
          "deliverySuspendedAt" = CASE WHEN p."status" = 'SUCCEEDED' AND EXISTS (
            SELECT 1 FROM "PaymentEvent" settled WHERE settled."id" = p."settlementEventId"
              AND settled."providerPaymentRecordId" = ${providerPayment.id}::uuid
          ) THEN COALESCE(p."deliverySuspendedAt", GREATEST(CURRENT_TIMESTAMP, p."completedAt"))
          ELSE p."deliverySuspendedAt" END
        WHERE p."id" = ${result.paymentId}::uuid AND p."environment" = 'SANDBOX' AND p."purpose" = 'ORDER_PAYMENT'
      `;
    }

    // Mark the original callback as reconciled.
    await transaction.paymentEvent.update({
      where: { id: eventId },

      data: {
        providerPaymentRecordId: providerPayment.id,
        processingStatus: "PROCESSED",
        reasonCode: null,
        processedAt: new Date(),
      },
    });

    return {
      status: "recorded" as const,
      paymentId: result.paymentId,
      providerPaymentRecordId: providerPayment.id,
      reconciliationEventId: evidence.id,
    };
  });
}
