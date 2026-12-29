
import "server-only";

import type {
  PrismaClient,
  PaymentAttempt,
} from "../../generated/prisma/client";

import {
  createNowPaymentsInvoice,
  getNowPaymentsSandboxIpnCallbackUrl,
  NowPaymentsError,
  type CreateNowPaymentsInvoiceInput,
} from "./nowpayments.server";

import {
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
  error: unknown,
): Promise<InvoiceResult> {
  // These errors occur before the external request.
  const definitelyNotSent =
    error instanceof NowPaymentsError &&
    (
      error.code === "disabled" ||
      error.code === "configuration" ||
      error.code === "invalid_request"
    );

  const errorCode =
    error instanceof NowPaymentsError
      ? error.code
      : "unexpected_error";

  try {
    if (definitelyNotSent) {
      const saved = await transitionInvoiceAttempt(
        database,
        attemptId,
        "SANDBOX",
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
        "SANDBOX",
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

  // Only sandbox attempts belonging to this customer.
  const loadAttempt = () =>
    database.paymentAttempt.findFirst({
      where: {
        id: attemptId,
        environment: "SANDBOX",
        payment: {
          customerId: customer.id,
          customer: { role: "CUSTOMER" },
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
    "SANDBOX",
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
    const ipnCallbackUrl = getNowPaymentsSandboxIpnCallbackUrl();
    const paymentHistoryUrl = new URL("/dashboard/payments", ipnCallbackUrl).href;
    const invoice = await createNowPaymentsInvoice({
      ...request, ipnCallbackUrl, successUrl: paymentHistoryUrl, cancelUrl: paymentHistoryUrl,
    }, "sandbox");

    if (!getTrustedInvoiceUrl(invoice.invoice_url)) {
      throw new NowPaymentsError("invalid_response");
    }

    if (
      request.payCurrency !== undefined &&
      invoice.pay_currency?.toLowerCase() !==
        request.payCurrency.toLowerCase()
    ) {
      throw new NowPaymentsError("invalid_response");
    }

    const saved = await transitionInvoiceAttempt(
      database,
      attempt.id,
      "SANDBOX",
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
    return recordFailure(database, attempt.id, error);
  }
}
