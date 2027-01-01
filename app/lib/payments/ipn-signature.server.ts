import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { type PaymentIdentifier, type PaymentStatus } from "./nowpayments.server";

const signaturePattern = /^[0-9a-f]{128}$/;
const maximumPayloadLength = 1_048_576;
const paymentStatuses = new Set<PaymentStatus>([
  "waiting", "confirming", "confirmed", "sending", "partially_paid", "finished", "failed", "refunded", "expired",
]);
const monetaryFields = ["price_amount", "pay_amount", "actually_paid", "actually_paid_at_fiat", "outcome_amount"] as const;
const identifierFields = ["invoice_id", "parent_payment_id", "purchase_id"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPaymentIdentifier(value: unknown): value is PaymentIdentifier {
  return (typeof value === "string" && value.trim().length > 0 && value.trim() === value)
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function isMonetaryValue(value: unknown): boolean {
  return (typeof value === "number" && Number.isFinite(value) && value >= 0)
    || (typeof value === "string" && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value));
}

function isJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 100) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  if (isRecord(value)) return Object.values(value).every((item) => isJsonValue(item, depth + 1));
  return false;
}

function hasValidPaymentShape(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || !isPaymentIdentifier(value.payment_id) || typeof value.payment_status !== "string"
    || !paymentStatuses.has(value.payment_status as PaymentStatus) || !isJsonValue(value)
    || !identifierFields.every((field) => !Object.prototype.hasOwnProperty.call(value, field)
      || value[field] === null || isPaymentIdentifier(value[field]))) {
    return false;
  }
  return monetaryFields.every((field) => !Object.prototype.hasOwnProperty.call(value, field)
    || (field !== "price_amount" && value[field] === null) || isMonetaryValue(value[field]))
    && (!Object.prototype.hasOwnProperty.call(value, "payment_extra_ids")
      || (Array.isArray(value.payment_extra_ids) && value.payment_extra_ids.every(isPaymentIdentifier)));
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value).sort()) sorted[key] = sortJsonKeys(value[key]);
    return sorted;
  }
  return value;
}

export function canonicalizePaymentPayload(value: unknown): string | undefined {
  return JSON.stringify(sortJsonKeys(value));
}

export function readNowPaymentsIpnSignature(headers: Headers): string | null {
  const signature = headers instanceof Headers ? headers.get("x-nowpayments-sig") : null;
  return signature && signaturePattern.test(signature) ? signature : null;
}

export function verifyNowPaymentsIpnSignature(
  rawPayload: string,
  headers: Headers,
  secret: string,
): boolean {
  const signature = readNowPaymentsIpnSignature(headers);
  if (typeof rawPayload !== "string" || rawPayload.length === 0 || rawPayload.length > maximumPayloadLength
    || signature === null
    || typeof secret !== "string" || secret.length === 0) {
    return false;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawPayload);
  } catch {
    return false;
  }
  if (!hasValidPaymentShape(payload)) return false;

  const canonicalPayload = canonicalizePaymentPayload(payload);
  if (canonicalPayload === undefined) return false;

  const expected = createHmac("sha512", secret).update(canonicalPayload, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
