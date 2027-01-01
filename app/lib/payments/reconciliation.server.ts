
import "server-only";

import type { PaymentEnvironment, PrismaClient } from "../../generated/prisma/client";

import {
  getNowPaymentsPaymentStatus,
} from "./nowpayments.server";

import {
  PaymentPersistenceError,
} from "./payment-store.server";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invoicePersistenceGraceMs = 5 * 60_000;

function amountMatches(
  amount: string | number | undefined,
  expectedCents: number,
): boolean {
  if (amount === undefined) return false;

  const value = String(amount);

  if (value.length > 100 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) {
    return false;
  }

  const [whole, fraction = ""] = value.split(".");

  // Reject non-zero amounts smaller than one cent.
  if (/[1-9]/.test(fraction.slice(2))) {
    return false;
  }

  const cents =
    BigInt(whole) * BigInt(100) +
    BigInt(fraction.padEnd(2, "0").slice(0, 2));

  return cents === BigInt(expectedCents);
}

function review(reason: string) {
  return {
    status: "review_required" as const,
    reason,
  };
}

export function inspectSandboxPayment(database: PrismaClient, eventId: string) {
  return inspectPayment(database, eventId, "SANDBOX");
}

export async function inspectPayment(
  database: PrismaClient,
  eventId: string,
  environment: PaymentEnvironment,
) {
  if (!uuidPattern.test(eventId)) {
    throw new PaymentPersistenceError("invalid_input");
  }

  // Retrieve an existing authenticated callback event.
  const event = await database.paymentEvent.findFirst({
    where: {
      id: eventId,
      environment,
      source: environment === "SANDBOX" ? "IPN" : { in: ["IPN", "RECOVERY"] },
    },
  });

  if (!event) {
    throw new PaymentPersistenceError("forbidden");
  }

  // Independently retrieve the payment from NOWPayments.
  const observation = await getNowPaymentsPaymentStatus(
    event.providerPaymentId,
    environment === "SANDBOX" ? "sandbox" : "production",
  );

  // Ensure the provider returned the requested payment.
  if (
    String(observation.payment_id) !==
    event.providerPaymentId
  ) {
    return review("payment_id_mismatch");
  }

  if (
    !observation.order_id ||
    observation.invoice_id == null
  ) {
    return review("missing_provider_reference");
  }

  if (
    event.attemptReference !== null &&
    event.attemptReference !== observation.order_id
  ) {
    return review("attempt_reference_mismatch");
  }

  if (
    event.providerInvoiceId !== null &&
    event.providerInvoiceId !==
      String(observation.invoice_id)
  ) {
    return review("invoice_id_mismatch");
  }

  // Match the provider response to a known local invoice.
  const attempt = await database.paymentAttempt.findFirst({
    where: {
      environment,
      reference: observation.order_id,
    },
    include: {
      payment: true,
    },
  });

  if (!attempt) return review("invoice_not_found");

  if (attempt.creationStatus === "REQUESTING" && attempt.providerInvoiceId === null
    && attempt.requestStartedAt && attempt.requestStartedAt.getTime() > Date.now() - invoicePersistenceGraceMs) {
    return { status: "deferred" as const, reason: "invoice_persistence_pending" };
  }

  const recoverInvoice = environment === "PRODUCTION" && attempt.creationStatus === "UNKNOWN"
    && attempt.payment.purpose === "ORDER_PAYMENT" && attempt.providerInvoiceId === null;

  if (!recoverInvoice && (attempt.creationStatus !== "CREATED" || attempt.providerInvoiceId !== String(observation.invoice_id))) {
    return review("invoice_not_found");
  }

  if (
    attempt.payment.currency !== "USD" ||
    observation.price_currency?.toLowerCase() !== "usd"
  ) {
    return review("currency_mismatch");
  }

  if (
    !amountMatches(
      observation.price_amount,
      attempt.payment.expectedAmountCents,
    )
  ) {
    return review("amount_mismatch");
  }

  // Identity and requested price match.
  // This does not prove that sufficient funds were paid.
  return {
    status: "matched" as const,
    paymentId: attempt.paymentId,
    attemptId: attempt.id,
    recoverInvoice,
    providerPaymentId: event.providerPaymentId,
    providerStatus: observation.payment_status,
    observation,
  };
}
