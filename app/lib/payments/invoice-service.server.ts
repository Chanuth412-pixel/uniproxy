
import "server-only";

import type {
  PrismaClient,
  PaymentAttempt,
  PaymentEnvironment,
} from "../../generated/prisma/client";

import {
  createNowPaymentsInvoice,
  getNowPaymentsProductionIpnCallbackUrl,
  getNowPaymentsSandboxIpnCallbackUrl,
  invalidNowPaymentsResponse,
  NowPaymentsError,
  type CreateNowPaymentsInvoiceInput,
} from "./nowpayments.server";

import {
  invoiceAmountMatches,
  PaymentPersistenceError,
  reconciledPaymentProgress,
  transitionInvoiceAttempt,
} from "./payment-store.server";

type Customer = {
  id: string;
  role: "CUSTOMER" | "ADMIN";
};

type InvoiceResult =
  | {
      status: "created";
      invoiceId: string;
      invoiceUrl: string;
    }
  | {
      status:
        | "in_progress"
        | "unknown"
        | "rejected"
        | "not_payable";
    };

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getTrustedInvoiceUrl(value: string): string | null {
  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (
        url.hostname === "nowpayments.io" ||
        url.hostname.endsWith(".nowpayments.io")
      )
    ) ? url.href : null;
  } catch {
    return null;
  }
}

function existingResult(
  attempt: PaymentAttempt,
): InvoiceResult {
  switch (attempt.creationStatus) {
    case "CREATED":
      if (
        !attempt.providerInvoiceId ||
        !attempt.invoiceUrl ||
        !getTrustedInvoiceUrl(attempt.invoiceUrl)
      ) {
        return { status: "unknown" };
      }

      return {
        status: "created",
        invoiceId: attempt.providerInvoiceId,
        invoiceUrl: attempt.invoiceUrl,
      };

    case "REQUESTING":
      return { status: "in_progress" };

    case "REJECTED":
      return { status: "rejected" };

    default:
      return { status: "unknown" };
  }
}

function buildInvoiceRequest(
  attempt: PaymentAttempt,
  expectedAmountCents: number,
): CreateNowPaymentsInvoiceInput {
  const snapshot = attempt.requestSnapshot;

  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    Array.isArray(snapshot) ||
    snapshot.priceAmountCents !== expectedAmountCents ||
    snapshot.price_currency !== "usd" ||
    snapshot.order_id !== attempt.reference
  ) {
    throw new PaymentPersistenceError("invalid_input");
  }

  const payCurrency = snapshot.pay_currency;
  const isFixedRate = snapshot.is_fixed_rate;
  const isFeePaidByUser = snapshot.is_fee_paid_by_user;

  if (
    (payCurrency !== undefined &&
      typeof payCurrency !== "string") ||
    (isFixedRate !== undefined &&
      typeof isFixedRate !== "boolean") ||
    (isFeePaidByUser !== undefined &&
      typeof isFeePaidByUser !== "boolean")
  ) {
    throw new PaymentPersistenceError("invalid_input");
  }

  return {
    priceAmountCents: expectedAmountCents,
    priceCurrency: "usd",
    orderId: attempt.reference,

    ...(payCurrency === undefined
      ? {}
      : { payCurrency }),

    ...(isFixedRate === undefined
      ? {}
      : { isFixedRate }),

    ...(isFeePaidByUser === undefined
      ? {}
      : { isFeePaidByUser }),
  };
}

async function recordFailure(
  database: PrismaClient,
  attemptId: string,
  environment: PaymentEnvironment,
  error: unknown,
): Promise<InvoiceResult> {
  // These errors occur before the external request.
  const definitelyNotSent =
    error instanceof NowPaymentsError &&
    (
      error.code === "disabled" ||
      error.code === "configuration" ||
      error.code === "production_locked" ||
      error.code === "invalid_request"
    );

  const errorCode =
    error instanceof NowPaymentsError
      ? error.diagnosticCode
      : "unexpected_error";

  try {
    if (definitelyNotSent) {
      const saved = await transitionInvoiceAttempt(
        database,
        attemptId,
        environment,
        {
          from: "REQUESTING",
          to: "REJECTED",
          errorCode,
        },
      );

      if (saved) return { status: "rejected" };
    } else {
      await transitionInvoiceAttempt(
        database,
        attemptId,
        environment,
        {
          from: "REQUESTING",
          to: "UNKNOWN",
          errorCode,
        },
      );
    }
  } catch {
    // If persistence fails, the existing REQUESTING
    // state must remain blocked until reconciliation.
  }

  return { status: "unknown" };
}

export async function createPaymentInvoice(
  database: PrismaClient,
  customer: Customer,
  attemptId: string,
  environment: PaymentEnvironment = "SANDBOX",
): Promise<InvoiceResult> {
  if (
    customer.role !== "CUSTOMER" ||
    !uuidPattern.test(customer.id)
  ) {
    throw new PaymentPersistenceError("forbidden");
  }

  if (!uuidPattern.test(attemptId)) {
    throw new PaymentPersistenceError("invalid_input");
  }

  const loadAttempt = () =>
    database.paymentAttempt.findFirst({
      where: {
        id: attemptId,
        environment,
        payment: {
          customerId: customer.id,
          customer: { role: "CUSTOMER" },
          ...(environment === "PRODUCTION" && { purpose: "ORDER_PAYMENT" as const }),
        },
      },
      include: { payment: true, providerPayments: reconciledPaymentProgress },
    });

  const attempt = await loadAttempt();

  if (!attempt) {
    throw new PaymentPersistenceError("forbidden");
  }

  if (attempt.payment.status !== "PENDING" || attempt.providerPayments.length > 0) {
    return { status: "not_payable" };
  }

  // Return an existing invoice instead of creating another.
  if (attempt.creationStatus !== "PREPARED") {
    return existingResult(attempt);
  }

  const request = buildInvoiceRequest(
    attempt,
    attempt.payment.expectedAmountCents,
  );

  // Only one concurrent request can claim this attempt.
  const claimed = await transitionInvoiceAttempt(
    database,
    attempt.id,
    environment,
    {
      from: "PREPARED",
      to: "REQUESTING",
    },
  );

  if (!claimed) {
    const current = await loadAttempt();

    if (!current) {
      throw new PaymentPersistenceError("forbidden");
    }

    if (current.payment.status !== "PENDING" || current.providerPayments.length > 0) {
      return { status: "not_payable" };
    }

    return existingResult(current);
  }

  try {
    // The database claim finishes before this API request.
    const ipnCallbackUrl = environment === "PRODUCTION"
      ? getNowPaymentsProductionIpnCallbackUrl() : getNowPaymentsSandboxIpnCallbackUrl();
    const paymentHistoryUrl = new URL("/dashboard/payments", ipnCallbackUrl).href;
    const invoice = await createNowPaymentsInvoice({
      ...request, ipnCallbackUrl, successUrl: paymentHistoryUrl, cancelUrl: paymentHistoryUrl,
    }, environment === "PRODUCTION" ? "production" : "sandbox");

    if (!getTrustedInvoiceUrl(invoice.invoice_url)) {
      throw invalidNowPaymentsResponse("invoice_url_untrusted");
    }

    // The CREATED transition enforces both checks again. Testing them here records which one failed.
    if (invoice.price_currency.toLowerCase() !== request.priceCurrency) {
      throw invalidNowPaymentsResponse("price_currency_mismatch");
    }

    if (!invoiceAmountMatches(invoice.price_amount, request.priceAmountCents)) {
      throw invalidNowPaymentsResponse("price_amount_mismatch");
    }

    if (
      request.payCurrency !== undefined &&
      invoice.pay_currency?.toLowerCase() !==
        request.payCurrency.toLowerCase()
    ) {
      throw invalidNowPaymentsResponse("pay_currency_mismatch");
    }

    const saved = await transitionInvoiceAttempt(
      database,
      attempt.id,
      environment,
      {
        from: "REQUESTING",
        to: "CREATED",
        invoice,
      },
    );

    if (!saved) {
      return { status: "unknown" };
    }

    return {
      status: "created",
      invoiceId: invoice.id,
      invoiceUrl: invoice.invoice_url,
    };
  } catch (error) {
    return recordFailure(database, attempt.id, environment, error);
  }
}
