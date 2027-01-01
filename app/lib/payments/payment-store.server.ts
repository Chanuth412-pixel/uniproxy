import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, PaymentEnvironment, PaymentPurpose, InvoiceCreationStatus } from "../../generated/prisma/client";
import type { NowPaymentsInvoice, NowPaymentsPaymentStatus } from "./nowpayments.server";
import { canonicalizePaymentPayload, verifyNowPaymentsIpnSignature } from "./ipn-signature.server";

// Customer identity must come from requireUser(), never from submitted form fields.
type Customer = { id: string; role: "CUSTOMER" | "ADMIN" };
type InvoiceOptions = { payCurrency?: string; isFixedRate?: boolean; isFeePaidByUser?: boolean };
type PaymentInput = InvoiceOptions & {
  environment: PaymentEnvironment;
  purpose: PaymentPurpose;
  orderId?: string;
  expectedAmountCents: number;
  idempotencyKey: string;
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PaymentPersistenceError extends Error {
  constructor(readonly code: "invalid_input" | "forbidden" | "conflict" | "unresolved_attempt" | "invalid_signature") {
    super(`Payment persistence rejected the operation (${code}).`);
    this.name = "PaymentPersistenceError";
  }
}

function validateEnvironment(environment: PaymentEnvironment) {
  if (environment !== "SANDBOX" && environment !== "PRODUCTION") throw new PaymentPersistenceError("invalid_input");
}

function validateCustomer(customer: Customer) {
  if (!customer || customer.role !== "CUSTOMER" || !uuidPattern.test(customer.id)) throw new PaymentPersistenceError("forbidden");
}

function invoiceOptions(input: InvoiceOptions) {
  if ((input.payCurrency !== undefined && !/^[a-zA-Z0-9]{2,20}$/.test(input.payCurrency))
    || (input.isFixedRate !== undefined && typeof input.isFixedRate !== "boolean")
    || (input.isFeePaidByUser !== undefined && typeof input.isFeePaidByUser !== "boolean")) {
    throw new PaymentPersistenceError("invalid_input");
  }
  return {
    ...(input.payCurrency === undefined ? {} : { pay_currency: input.payCurrency.toLowerCase() }),
    ...(input.isFixedRate === undefined ? {} : { is_fixed_rate: input.isFixedRate }),
    ...(input.isFeePaidByUser === undefined ? {} : { is_fee_paid_by_user: input.isFeePaidByUser }),
  };
}

function fingerprint(value: unknown) {
  const canonical = canonicalizePaymentPayload(value);
  if (canonical === undefined) throw new PaymentPersistenceError("invalid_input");
  return createHash("sha256").update(canonical).digest("hex");
}

export function invoiceAmountMatches(amount: string, expectedCents: number) {
  if (amount.length > 100 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(amount)) return false;
  const [whole, fraction = ""] = amount.split(".");
  if (/[1-9]/.test(fraction.slice(2))) return false;
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  return cents === BigInt(expectedCents);
}

function attemptData(payment: { id: string; environment: PaymentEnvironment; expectedAmountCents: number },
  attemptNumber: number, idempotencyKey: string, options: ReturnType<typeof invoiceOptions>) {
  const id = randomUUID();
  const reference = `UPA-${id.replaceAll("-", "").toUpperCase()}`;
  const request = { priceAmountCents: payment.expectedAmountCents, price_currency: "usd", ...options };
  return {
    id, reference, paymentId: payment.id, environment: payment.environment, attemptNumber, idempotencyKey,
    requestFingerprint: fingerprint(request), requestSnapshot: { ...request, order_id: reference },
  };
}

export async function createPaymentWithAttempt(database: PrismaClient, customer: Customer, input: PaymentInput) {
  validateCustomer(customer);
  validateEnvironment(input.environment);
  if (!Number.isSafeInteger(input.expectedAmountCents) || input.expectedAmountCents < 1 || input.expectedAmountCents > 2_147_483_647
    || !uuidPattern.test(input.idempotencyKey)
    || !["WALLET_DEPOSIT", "ORDER_PAYMENT"].includes(input.purpose)
    || (input.purpose === "ORDER_PAYMENT" ? !input.orderId || !uuidPattern.test(input.orderId) : input.orderId !== undefined)) {
    throw new PaymentPersistenceError("invalid_input");
  }
  const options = invoiceOptions(input);
  const idempotencyKey = input.idempotencyKey.toLowerCase();
  const orderId = input.orderId?.toLowerCase() ?? null;
  const requestFingerprint = fingerprint([input.purpose, orderId, input.environment, input.expectedAmountCents, "USD", options]);

  return database.$transaction(async (transaction) => {
    const owner = await transaction.user.findFirst({ where: { id: customer.id, role: "CUSTOMER" }, select: { id: true } });
    if (!owner) throw new PaymentPersistenceError("forbidden");
    const id = randomUUID();
    const { count } = await transaction.payment.createMany({
      data: {
        id, reference: `UPP-${id.replaceAll("-", "").toUpperCase()}`, customerId: customer.id,
        purpose: input.purpose, orderId, environment: input.environment, expectedAmountCents: input.expectedAmountCents,
        idempotencyKey, requestFingerprint,
      },
      skipDuplicates: true,
    });
    const payment = await transaction.payment.findUnique({
      where: { customerId_environment_idempotencyKey: { customerId: customer.id, environment: input.environment, idempotencyKey } },
    });
    if (!payment || payment.requestFingerprint !== requestFingerprint) throw new PaymentPersistenceError("conflict");
    if (count === 1) {
      await transaction.paymentAttempt.create({ data: attemptData(payment, 1, idempotencyKey, options) });
    }
    return transaction.payment.findUniqueOrThrow({ where: { id: payment.id }, include: { attempts: { orderBy: { attemptNumber: "asc" } } } });
  });
}

export async function preparePaymentAttempt(database: PrismaClient, customer: Customer, paymentId: string,
  environment: PaymentEnvironment, idempotencyKey: string, input: InvoiceOptions = {}) {
  validateCustomer(customer);
  validateEnvironment(environment);
  if (!uuidPattern.test(paymentId) || !uuidPattern.test(idempotencyKey)) throw new PaymentPersistenceError("invalid_input");
  const options = invoiceOptions(input);
  return database.$transaction(async (transaction) => {
    // Serializes attempt numbering and simultaneous retry submissions for this customer payment.
    const rows = await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Payment" WHERE "id" = ${paymentId}::uuid
      AND "customerId" = ${customer.id}::uuid AND "environment"::text = ${environment} FOR UPDATE`;
    if (!rows.length) throw new PaymentPersistenceError("forbidden");
    const payment = await transaction.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { attempts: true } });
    const nextNumber = Math.max(0, ...payment.attempts.map((attempt) => attempt.attemptNumber)) + 1;
    const next = attemptData(payment, nextNumber, idempotencyKey.toLowerCase(), options);
    const previous = payment.attempts.find((attempt) => attempt.idempotencyKey === next.idempotencyKey);
    if (previous) {
      if (previous.requestFingerprint !== next.requestFingerprint) throw new PaymentPersistenceError("conflict");
      return previous;
    }
    if (payment.status !== "PENDING" || payment.attempts.some((attempt) => attempt.creationStatus !== "REJECTED")) {
      throw new PaymentPersistenceError("unresolved_attempt");
    }
    return transaction.paymentAttempt.create({ data: next });
  });
}

type AttemptTransition =
  | { from: "PREPARED"; to: "REQUESTING" }
  | { from: "REQUESTING"; to: "UNKNOWN"; errorCode: string }
  | { from: "REQUESTING" | "UNKNOWN"; to: "REJECTED"; errorCode: string }
  | { from: "REQUESTING" | "UNKNOWN"; to: "CREATED"; invoice: NowPaymentsInvoice };

export function markInterruptedInvoices(database: PrismaClient, environment: PaymentEnvironment, now = new Date()) {
  return database.paymentAttempt.updateMany({
    where: { environment, creationStatus: "REQUESTING", requestStartedAt: { lte: new Date(now.getTime() - 5 * 60_000) } },
    data: { creationStatus: "UNKNOWN", lastErrorCode: "dispatch_interrupted", nextReconcileAt: now },
  });
}

export function markInterruptedSandboxInvoices(database: PrismaClient, now = new Date()) {
  return markInterruptedInvoices(database, "SANDBOX", now);
}

export async function transitionInvoiceAttempt(database: PrismaClient, attemptId: string, environment: PaymentEnvironment,
  transition: AttemptTransition) {
  validateEnvironment(environment);
  const allowed: Record<string, readonly InvoiceCreationStatus[]> = {
    PREPARED: ["REQUESTING"], REQUESTING: ["UNKNOWN", "REJECTED", "CREATED"], UNKNOWN: ["REJECTED", "CREATED"],
  };
  if (!uuidPattern.test(attemptId) || !allowed[transition.from]?.includes(transition.to)) throw new PaymentPersistenceError("invalid_input");
  const now = new Date();
  const data: Prisma.PaymentAttemptUpdateManyMutationInput = { creationStatus: transition.to };
  if (transition.to === "REQUESTING") data.requestStartedAt = now;
  if (transition.to === "UNKNOWN" || transition.to === "REJECTED") {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(transition.errorCode)) throw new PaymentPersistenceError("invalid_input");
    data.lastErrorCode = transition.errorCode;
    data.nextReconcileAt = transition.to === "UNKNOWN" ? now : null;
  }
  if (transition.from === "UNKNOWN") data.lastReconciledAt = now;
  if (transition.to === "CREATED") {
    const attempt = await database.paymentAttempt.findFirst({ where: { id: attemptId, environment }, include: { payment: true } });
    if (!attempt) throw new PaymentPersistenceError("forbidden");
    const invoice = transition.invoice;
    let url: URL;
    try { url = new URL(invoice.invoice_url); } catch { throw new PaymentPersistenceError("invalid_input"); }
    if (!invoice.id || invoice.id.trim() !== invoice.id || url.protocol !== "https:" || url.username || url.password
      || invoice.price_currency.toUpperCase() !== "USD" || !invoiceAmountMatches(invoice.price_amount, attempt.payment.expectedAmountCents)) {
      throw new PaymentPersistenceError("invalid_input");
    }
    Object.assign(data, { providerInvoiceId: invoice.id, invoiceUrl: invoice.invoice_url, invoiceCreatedAt: now, nextReconcileAt: now, lastErrorCode: null });
  }
  const { count } = await database.paymentAttempt.updateMany({
    where: {
      id: attemptId, environment, creationStatus: transition.from,
      ...(transition.to === "REQUESTING" ? { payment: { status: "PENDING" as const } } : {}),
    },
    data,
  });
  return count === 1;
}

const customerPaymentSelection = {
  id: true, reference: true, purpose: true, orderId: true, environment: true, expectedAmountCents: true,
  currency: true, status: true, createdAt: true, completedAt: true,
  attempts: { orderBy: { attemptNumber: "asc" }, select: {
    id: true, reference: true, attemptNumber: true, creationStatus: true, createdAt: true, invoiceCreatedAt: true,
    providerPayments: { select: { providerStatus: true, verificationStatus: true, completedAt: true } },
  } },
} satisfies Prisma.PaymentSelect;

// A waiting observation can be created just by opening the hosted invoice.
export const reconciledPaymentProgress = {
  where: { events: { some: { source: "RECONCILIATION", payload: { path: ["payment_status"], not: "waiting" } } } },
  select: { id: true }, take: 1,
} satisfies Prisma.PaymentAttempt$providerPaymentsArgs;

export async function findCustomerPayment(database: PrismaClient, customer: Customer, environment: PaymentEnvironment, id: string) {
  validateCustomer(customer);
  validateEnvironment(environment);
  if (!uuidPattern.test(id)) return null;
  return database.payment.findFirst({ where: { id, customerId: customer.id, environment }, select: customerPaymentSelection });
}

export async function listCustomerPayments(database: PrismaClient, customer: Customer, environment: PaymentEnvironment) {
  validateCustomer(customer);
  validateEnvironment(environment);
  return database.payment.findMany({ where: { customerId: customer.id, environment }, select: customerPaymentSelection,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 });
}

export async function listCustomerOrderPayments(database: PrismaClient, customer: Customer, environment: PaymentEnvironment) {
  validateCustomer(customer);
  validateEnvironment(environment);
  return database.payment.findMany({
    where: {
      customerId: customer.id,
      customer: { role: "CUSTOMER" },
      environment,
      purpose: "ORDER_PAYMENT",
      order: {
        customerId: customer.id, mode: "PAYABLE", paymentEnvironment: environment,
        ...(environment === "PRODUCTION" && { NOT: { fulfillment: { is: { executionMode: "SIMULATED" } } } }),
      },
    },
    select: {
      id: true, expectedAmountCents: true, currency: true, status: true, createdAt: true, deliverySuspendedAt: true,
      order: { select: { reference: true, status: true } },
      attempts: {
        orderBy: { attemptNumber: "desc" }, take: 1,
        select: { creationStatus: true, providerInvoiceId: true, invoiceUrl: true,
          providerPayments: reconciledPaymentProgress,
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
  });
}

// Call only after a server-side provider lookup or verified event correlation.
// Existing records are returned unchanged so an old observation cannot regress their status.
export async function recordProviderPayment(database: PrismaClient, attemptId: string, environment: PaymentEnvironment,
  observation: NowPaymentsPaymentStatus) {
  validateEnvironment(environment);
  const providerPaymentId = String(observation.payment_id);
  if (!uuidPattern.test(attemptId) || !providerPaymentId.trim() || providerPaymentId.trim() !== providerPaymentId
    || (typeof observation.payment_id === "number" && (!Number.isSafeInteger(observation.payment_id) || observation.payment_id < 0))) {
    throw new PaymentPersistenceError("invalid_input");
  }
  return database.$transaction(async (transaction) => {
    const attempt = await transaction.paymentAttempt.findFirst({ where: { id: attemptId, environment } });
    if (!attempt || observation.order_id !== attempt.reference || !attempt.providerInvoiceId
      || String(observation.invoice_id) !== attempt.providerInvoiceId) throw new PaymentPersistenceError("conflict");
    await transaction.providerPayment.createMany({ data: {
      attemptId, environment, providerPaymentId, providerStatus: observation.payment_status,
      purchaseId: observation.purchase_id == null ? null : String(observation.purchase_id),
      amountSnapshot: JSON.parse(JSON.stringify(observation)) as Prisma.InputJsonObject,
    }, skipDuplicates: true });
    const payment = await transaction.providerPayment.findUniqueOrThrow({ where: { environment_providerPaymentId: { environment, providerPaymentId } } });
    if (payment.attemptId !== attemptId) throw new PaymentPersistenceError("conflict");
    return payment;
  });
}

export async function recordVerifiedPaymentIpn(database: PrismaClient, environment: PaymentEnvironment,
  rawPayload: string, headers: Headers, secret: string) {
  validateEnvironment(environment);
  if (!verifyNowPaymentsIpnSignature(rawPayload, headers, secret)) throw new PaymentPersistenceError("invalid_signature");
  const payload = JSON.parse(rawPayload) as Prisma.InputJsonObject;
  const providerPaymentId = String(payload.payment_id);
  const payloadHash = fingerprint(payload);
  return database.$transaction(async (transaction) => {
    // Linking is deferred until invoice/reference/amount reconciliation has succeeded.
    await transaction.paymentEvent.createMany({ data: {
      environment, providerPaymentId, source: "IPN", payloadHash, payload,
      providerInvoiceId: payload.invoice_id == null ? null : String(payload.invoice_id),
      attemptReference: typeof payload.order_id === "string" ? payload.order_id : null,
    }, skipDuplicates: true });
    return transaction.paymentEvent.findUniqueOrThrow({ where: { environment_source_payloadHash: { environment, source: "IPN", payloadHash } } });
  });
}
