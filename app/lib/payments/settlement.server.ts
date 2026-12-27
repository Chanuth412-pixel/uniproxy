
import "server-only";

import type {
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client";

import {
  getNowPaymentsPaymentStatus,
} from "./nowpayments.server";

import {
  assessPaymentForSettlement,
} from "./settlement-policy.server";

import {
  canonicalizePaymentPayload,
} from "./ipn-signature.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

import {
  enqueueSandboxFulfillment,
} from "../fulfillment/store.server";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function review(reason: string) {
  return {
    status: "review_required" as const,
    reason,
  };
}

function priceMatches(
  amount: string | number | undefined,
  expectedCents: number,
): boolean {
  if (amount === undefined) return false;

  const value = String(amount);

  if (
    value.length > 100 ||
    !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)
  ) {
    return false;
  }

  const [whole, fraction = ""] = value.split(".");

  if (/[1-9]/.test(fraction.slice(2))) {
    return false;
  }

  const cents =
    BigInt(whole) * BigInt(100) +
    BigInt(fraction.padEnd(2, "0").slice(0, 2));

  return cents === BigInt(expectedCents);
}

export async function settleSandboxPayment(
  database: PrismaClient,
  eventId: string,
) {
  if (!uuidPattern.test(eventId)) {
    throw new PaymentPersistenceError("invalid_input");
  }

  // Only accept stored sandbox reconciliation evidence.
  const existingEvent =
    await database.paymentEvent.findFirst({
      where: {
        id: eventId,
        environment: "SANDBOX",
        source: "RECONCILIATION",
      },
    });

  if (!existingEvent) {
    throw new PaymentPersistenceError("forbidden");
  }

  // Obtain a fresh observation before opening the transaction.
  const observation = await getNowPaymentsPaymentStatus(
    existingEvent.providerPaymentId,
    "sandbox",
  );

  return database.$transaction(async (tx) => {
    const event = await tx.paymentEvent.findUniqueOrThrow({
      where: { id: eventId },

      include: {
        providerPayment: {
          include: {
            attempt: {
              include: {
                payment: {
                  include: { order: true },
                },
              },
            },
          },
        },
      },
    });

    const provider = event.providerPayment;

    if (!provider) {
      return review("missing_provider_payment");
    }

    const attempt = provider.attempt;
    const payment = attempt.payment;
    const order = payment.order;

    // Direct order payments only.
    if (
      payment.purpose !== "ORDER_PAYMENT" ||
      !order ||
      order.mode !== "PAYABLE"
    ) {
      return review("not_payable_order");
    }

    // Ensure all records belong to the sandbox environment.
    if (
      event.environment !== "SANDBOX" ||
      provider.environment !== "SANDBOX" ||
      attempt.environment !== "SANDBOX" ||
      payment.environment !== "SANDBOX" ||
      order.paymentEnvironment !== "SANDBOX"
    ) {
      return review("environment_mismatch");
    }

    // Handle previously completed settlement.
    if (payment.status === "SUCCEEDED") {
      if (
        payment.settlementEventId === event.id &&
        order.status === "PAID"
      ) {
        return {
          status: "already_settled" as const,
          paymentId: payment.id,
          orderId: order.id,
        };
      }

      return review("payment_already_settled");
    }

    if (
      payment.status !== "PENDING" ||
      order.status !== "AWAITING_PAYMENT" ||
      event.processingStatus !== "PENDING" ||
      attempt.creationStatus !== "CREATED"
    ) {
      return review("invalid_settlement_state");
    }

    // Validate ownership and the frozen order price.
    if (
      payment.customerId !== order.customerId ||
      payment.expectedAmountCents !==
        order.sellingPriceCents ||
      payment.currency !== "USD" ||
      order.currency !== "USD"
    ) {
      return review("order_identity_mismatch");
    }

    // Validate provider identifiers.
    if (
      String(observation.payment_id) !==
        provider.providerPaymentId ||
      event.providerPaymentId !==
        provider.providerPaymentId ||
      observation.invoice_id == null ||
      String(observation.invoice_id) !==
        attempt.providerInvoiceId ||
      observation.order_id !== attempt.reference ||
      event.providerInvoiceId !==
        attempt.providerInvoiceId ||
      event.attemptReference !== attempt.reference
    ) {
      return review("provider_identity_mismatch");
    }

    // Older evidence may contain a decimal rounded by JSON.parse.
    if (event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      && (typeof event.payload.pay_amount === "number" || typeof event.payload.actually_paid === "number")) {
      return review("amount_precision_unconfirmed");
    }

    // Confirm that saved evidence still matches
    // the independently retrieved provider response.
    if (
      canonicalizePaymentPayload(event.payload) !==
      canonicalizePaymentPayload(observation)
    ) {
      return review("provider_observation_changed");
    }

    if (
      observation.price_currency?.toLowerCase() !== "usd" ||
      !priceMatches(
        observation.price_amount,
        payment.expectedAmountCents,
      )
    ) {
      return review("price_mismatch");
    }

    // Apply the existing settlement policy.
    const assessment =
      assessPaymentForSettlement(observation);

    if (assessment.status !== "candidate") {
      return assessment;
    }

    // Avoid automatic settlement of amounts whose
    // exact decimal precision may have been lost.
    if (
      typeof observation.pay_amount !== "string" ||
      typeof observation.actually_paid !== "string"
    ) {
      return review("amount_precision_unconfirmed");
    }

    if (
      provider.refundedAt !== null ||
      provider.providerStatus === "refunded" ||
      provider.verificationStatus === "REVIEW_REQUIRED"
    ) {
      return review("provider_requires_review");
    }

    const recordedRefund = await tx.paymentEvent.count({ where: {
      environment: "SANDBOX", source: "RECONCILIATION", providerPaymentRecordId: provider.id,
      payload: { path: ["payment_status"], equals: "refunded" },
    } });
    if (recordedRefund) return review("refunded_payment");

    const snapshot = attempt.requestSnapshot;

    if (
      !snapshot ||
      typeof snapshot !== "object" ||
      Array.isArray(snapshot)
    ) {
      return review("invalid_invoice_snapshot");
    }

    if (
      snapshot.pay_currency !== undefined &&
      (
        typeof snapshot.pay_currency !== "string" ||
        snapshot.pay_currency.toLowerCase() !==
          observation.pay_currency?.toLowerCase()
      )
    ) {
      return review("payment_currency_mismatch");
    }

    // Multiple provider payments require manual review.
    const providerCount = await tx.providerPayment.count({
      where: {
        environment: "SANDBOX",
        attempt: { paymentId: payment.id },
      },
    });

    if (providerCount !== 1) {
      return review("multiple_provider_payments");
    }

    const now = new Date();

    const payload = JSON.parse(
      JSON.stringify(observation),
    ) as Prisma.InputJsonObject;

    // 1. Record verified provider payment.
    await tx.providerPayment.update({
      where: { id: provider.id },
      data: {
        providerStatus: "finished",
        verificationStatus: "VERIFIED",
        amountSnapshot: payload,
        lastVerifiedAt: now,
        completedAt: provider.completedAt ?? now,
      },
    });

    // 2. Mark the reconciliation evidence as processed.
    await tx.paymentEvent.update({
      where: { id: event.id },
      data: {
        processingStatus: "PROCESSED",
        processedAt: now,
        reasonCode: null,
      },
    });

    // 3. Mark the payment as successful.
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        completedAt: now,
        settlementEventId: event.id,
      },
    });

    // 4. Mark the order as paid.
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: "PAID",
      },
    });

    // 5. Queue simulated fulfillment.
// This must remain inside the settlement transaction.

await enqueueSandboxFulfillment(tx, {
  orderId: order.id,
  paymentId: payment.id,
  settlementEventId: event.id,

  purchaseSnapshot: {
    supplierPackageId: order.supplierPackageId,
    packageId: order.packageId,
    productType: order.productType,
    configuration: order.configuration,
    durationDays: order.durationDays,
    bandwidthGb: order.bandwidthGb,
    ipQuantity: order.ipQuantity,
    countryAllocation: order.countryAllocation,
    addOns: order.addOns,
    catalogBasePriceCents: order.catalogBasePriceCents,
    markupPercent: order.markupPercent.toString(),
    sellingPriceCents: order.sellingPriceCents,
    currency: order.currency,
    pricingSource: order.pricingSource,
  },
});

    return {
      status: "settled" as const,
      paymentId: payment.id,
      orderId: order.id,
    };
  }, {
    isolationLevel: "Serializable",
  });
}
