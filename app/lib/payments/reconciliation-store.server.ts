
import "server-only";

import { createHash, randomUUID } from "node:crypto";

import type {
  Prisma,
  PrismaClient,
  PaymentEnvironment,
} from "../../generated/prisma/client";

import {
  inspectPayment,
} from "./reconciliation.server";

import {
  canonicalizePaymentPayload,
} from "./ipn-signature.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";
import { isNowPaymentsProductionProcessingEnabled, NowPaymentsError } from "./nowpayments.server";

export async function enqueueProductionPaymentRecovery(database: PrismaClient, providerPaymentId: string) {
  if (!isNowPaymentsProductionProcessingEnabled()) throw new NowPaymentsError("configuration");
  if (!/^\d{1,40}$/.test(providerPaymentId)) throw new PaymentPersistenceError("invalid_input");

  await database.paymentEvent.create({ data: {
    environment: "PRODUCTION", source: "RECOVERY", providerPaymentId,
    payloadHash: createHash("sha256").update(randomUUID()).digest("hex"),
    payload: { payment_id: providerPaymentId },
  } });
}

export function reconcileSandboxPayment(database: PrismaClient, eventId: string) {
  return reconcilePayment(database, eventId, "SANDBOX");
}

export async function reconcilePayment(
  database: PrismaClient,
  eventId: string,
  environment: PaymentEnvironment,
) {
  // Contact NOWPayments before opening a database transaction.
  const result = await inspectPayment(
    database,
    eventId,
    environment,
  );

  return database.$transaction(async (transaction) => {
    // Prevent simultaneous processing of the same event.
    const rows = await transaction.$queryRaw<
      { id: string }[]
    >`
      SELECT "id"
      FROM "PaymentEvent"
      WHERE "id" = ${eventId}::uuid
        AND "environment" = ${environment}::"PaymentEnvironment"
        AND ("source" = 'IPN' OR ("environment" = 'PRODUCTION' AND "source" = 'RECOVERY'))
      FOR UPDATE
    `;

    if (rows.length !== 1) {
      throw new PaymentPersistenceError("forbidden");
    }

    const event =
      await transaction.paymentEvent.findUniqueOrThrow({
        where: { id: eventId },
      });

    if (event.processingStatus !== "PENDING") {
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

    // Serialize observation and settlement decisions on the same payment.
    await transaction.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${result.paymentId}::uuid FOR UPDATE`;

    if (result.recoverInvoice) {
      const invoiceId = String(observation.invoice_id);
      const owner = await transaction.paymentAttempt.findUnique({
        where: { environment_providerInvoiceId: { environment, providerInvoiceId: invoiceId } },
        select: { id: true },
      });
      const now = new Date();
      const recovered = owner?.id === result.attemptId || (!owner && (await transaction.paymentAttempt.updateMany({
        where: { id: result.attemptId, environment, creationStatus: "UNKNOWN", providerInvoiceId: null },
        data: { creationStatus: "CREATED", providerInvoiceId: invoiceId, invoiceCreatedAt: now,
          lastReconciledAt: now, nextReconcileAt: null, lastErrorCode: null },
      })).count === 1);
      if (!recovered) {
        const reason = "invoice_recovery_conflict";
        await transaction.paymentEvent.update({ where: { id: eventId }, data: {
          processingStatus: "REVIEW_REQUIRED", reasonCode: reason, processedAt: now,
        } });
        return { status: "review_required" as const, reason };
      }
    }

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
        environment,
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
            environment,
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
        environment,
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
            environment,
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

    if (event.source === "RECOVERY" && !assessment && observation.payment_status === "finished") {
      await transaction.paymentEvent.updateMany({
        where: { id: evidence.id, processingStatus: "REVIEW_REQUIRED",
          reasonCode: { in: ["provider_lookup_retry_exhausted", "provider_observation_changed"] } },
        data: { processingStatus: "PENDING", reasonCode: null, processedAt: null, retryCount: 0, retryAfter: null },
      });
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
        WHERE p."id" = ${result.paymentId}::uuid AND p."environment" = ${environment}::"PaymentEnvironment" AND p."purpose" = 'ORDER_PAYMENT'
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
