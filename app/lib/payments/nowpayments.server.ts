import "server-only";

import { isIP } from "node:net";
import { readBoundedUtf8 } from "../http/body.server";
import { isCustomerTesting } from "../customer-mode.server";

const apiBaseUrls = {
  sandbox: "https://api-sandbox.nowpayments.io/v1",
  production: "https://api.nowpayments.io/v1",
} as const;

const defaultTimeoutMs = 10_000;
const sandboxIpnPath = "/api/payments/nowpayments/sandbox/ipn";
const productionIpnPath = "/api/payments/nowpayments/production/ipn";
const paymentStatuses = [
  "waiting", "confirming", "confirmed", "sending", "partially_paid", "finished", "failed", "refunded", "expired",
] as const;
const exactAmountFields = new Set(["price_amount", "pay_amount", "actually_paid", "outcome_amount"]);

const errorMessages = {
  disabled: "NOWPayments operations are disabled.",
  production_locked: "Production invoice creation is disabled.",
  configuration: "NOWPayments configuration is missing or invalid.",
  timeout: "The NOWPayments request timed out.",
  network: "Could not communicate with NOWPayments.",
  authentication: "NOWPayments denied API access.",
  rate_limit: "The NOWPayments API rate limit was reached.",
  supplier_error: "The NOWPayments API is temporarily unavailable.",
  request_failed: "The NOWPayments API rejected the request.",
  invalid_request: "The NOWPayments request parameters are invalid.",
  invalid_response: "The NOWPayments API returned an invalid response.",
} as const;

type InvoiceField = "id" | "invoice_url" | "price_amount" | "price_currency" | "pay_currency";
// Fixed labels only. Provider content must never reach stored or displayed diagnostics.
export type InvalidResponseReason = "json_invalid" | "body_invalid" | "invoice_url_untrusted" | `http_${number}`
  | `${InvoiceField}_${"missing" | "invalid" | "mismatch"}`;

export class NowPaymentsError extends Error {
  constructor(readonly code: keyof typeof errorMessages, readonly status?: number, readonly reason?: InvalidResponseReason) {
    super(errorMessages[code]);
    this.name = "NowPaymentsError";
  }

  get diagnosticCode(): string {
    return this.reason ? `${this.code}_${this.reason}` : this.code;
  }
}

export function invalidNowPaymentsResponse(reason: InvalidResponseReason, status?: number): NowPaymentsError {
  return new NowPaymentsError("invalid_response", status, reason);
}

export type NowPaymentsEnvironment = keyof typeof apiBaseUrls;
export type PaymentIdentifier = string | number;
export type DecimalAmount = string | number;
export type PaymentStatus = typeof paymentStatuses[number];

export type CreateNowPaymentsInvoiceInput = {
  priceAmountCents: number;
  priceCurrency: string;
  payCurrency?: string;
  orderId?: string;
  orderDescription?: string;
  ipnCallbackUrl?: string;
  successUrl?: string;
  cancelUrl?: string;
  isFixedRate?: boolean;
  isFeePaidByUser?: boolean;
};

export type NowPaymentsInvoice = {
  id: string;
  invoice_url: string;
  price_amount: string;
  price_currency: string;
  pay_currency: string | null;
};

export type NowPaymentsPaymentStatus = {
  payment_id: PaymentIdentifier;
  payment_status: PaymentStatus;
  invoice_id?: PaymentIdentifier | null;
  pay_address?: string | null;
  payin_extra_id?: string | null;
  price_amount?: DecimalAmount;
  price_currency?: string;
  pay_amount?: DecimalAmount | null;
  actually_paid?: DecimalAmount | null;
  pay_currency?: string;
  order_id?: string | null;
  order_description?: string | null;
  purchase_id?: PaymentIdentifier | null;
  parent_payment_id?: PaymentIdentifier | null;
  outcome_amount?: DecimalAmount | null;
  outcome_currency?: string | null;
  payment_extra_ids?: PaymentIdentifier[];
};

type RequestConfiguration = {
  environment: NowPaymentsEnvironment;
  apiKey: string;
  timeoutMs: number;
};

function readRequestTimeout(env: NodeJS.ProcessEnv): number | null {
  const timeout = Number(env.NOWPAYMENTS_REQUEST_TIMEOUT_MS?.trim() || defaultTimeoutMs);
  return Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= 2_147_483_647 ? timeout : null;
}

function requestConfiguration(): RequestConfiguration {
  const enabled = process.env.NOWPAYMENTS_ENABLED?.trim() ?? "false";
  if (enabled === "false") throw new NowPaymentsError("disabled");
  if (enabled !== "true") throw new NowPaymentsError("configuration");

  const environment = process.env.NOWPAYMENTS_ENVIRONMENT?.trim() || "sandbox";
  if (environment !== "sandbox" && environment !== "production") {
    throw new NowPaymentsError("configuration");
  }

  const apiKeyName = environment === "sandbox" ? "NOWPAYMENTS_SANDBOX_API_KEY" : "NOWPAYMENTS_PRODUCTION_API_KEY";
  const apiKey = process.env[apiKeyName]?.trim();
  const timeoutMs = readRequestTimeout(process.env);
  if (!apiKey || timeoutMs === null) {
    throw new NowPaymentsError("configuration");
  }

  return { environment, apiKey, timeoutMs };
}

export function readNowPaymentsSandboxIpnSecret(): string | null {
  const enabled = process.env.NOWPAYMENTS_ENABLED?.trim() === "true";
  const environment = process.env.NOWPAYMENTS_ENVIRONMENT?.trim();
  const secret = process.env.NOWPAYMENTS_SANDBOX_IPN_SECRET;
  return isCustomerTesting() && enabled && environment === "sandbox" && secret?.trim() ? secret : null;
}

export function getNowPaymentsSandboxIpnCallbackUrl(): string {
  if (requestConfiguration().environment !== "sandbox" || !readNowPaymentsSandboxIpnSecret()) {
    throw new NowPaymentsError("configuration");
  }

  return parseIpnCallback(process.env.NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL, sandboxIpnPath);
}

export function isNowPaymentsProductionProcessingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.UNIPROXY_CUSTOMER_MODE?.trim() === "live"
    && env.NOWPAYMENTS_ENABLED?.trim() === "true"
    && env.NOWPAYMENTS_ENVIRONMENT?.trim() === "production"
    && productionConfigurationProblems(env).length === 0;
}

export function isNowPaymentsProductionCheckoutEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED?.trim() === "true"
    && isNowPaymentsProductionProcessingEnabled(env);
}

export function readNowPaymentsProductionIpnSecret(): string | null {
  return isNowPaymentsProductionProcessingEnabled() ? process.env.NOWPAYMENTS_PRODUCTION_IPN_SECRET ?? null : null;
}

export function getNowPaymentsProductionIpnCallbackUrl(): string {
  if (!isNowPaymentsProductionCheckoutEnabled()) throw new NowPaymentsError("production_locked");
  return parseIpnCallback(process.env.NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL, productionIpnPath);
}

function parseIpnCallback(value: string | undefined, path: string): string {
  const input = value?.trim() ?? "";
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new NowPaymentsError("configuration");
  }

  const hostname = url.hostname.replace(/\.$/, "");
  if (!/^https:\/\/[^/]/i.test(input) || url.protocol !== "https:" || url.username || url.password
    || url.href !== `${url.origin}${path}`
    || (path === productionIpnPath && (!hostname.includes(".") || isIP(hostname) !== 0 || url.port !== ""))
    || hostname === "localhost" || hostname.endsWith(".localhost")
    || /^127(?:\.\d{1,3}){3}$/.test(hostname) || hostname === "[::1]") {
    throw new NowPaymentsError("configuration");
  }
  return url.href;
}

function productionConfigurationProblems(env: NodeJS.ProcessEnv): string[] {
  const apiKey = env.NOWPAYMENTS_PRODUCTION_API_KEY?.trim();
  const ipnSecret = env.NOWPAYMENTS_PRODUCTION_IPN_SECRET?.trim();
  const problems: string[] = [];
  if (!apiKey || apiKey === env.NOWPAYMENTS_SANDBOX_API_KEY?.trim()) problems.push("NOWPAYMENTS_PRODUCTION_API_KEY");
  if (!ipnSecret || ipnSecret === env.NOWPAYMENTS_SANDBOX_IPN_SECRET?.trim()) problems.push("NOWPAYMENTS_PRODUCTION_IPN_SECRET");
  try {
    parseIpnCallback(env.NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL, productionIpnPath);
  } catch {
    problems.push("NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL");
  }
  if (readRequestTimeout(env) === null) problems.push("NOWPAYMENTS_REQUEST_TIMEOUT_MS");
  return problems;
}

export function inspectNowPaymentsProductionConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const problems = productionConfigurationProblems(env);
  if (![undefined, "false", "true"].includes(env.UNIPROXY_PRODUCTION_CHECKOUT_ENABLED?.trim())) {
    problems.push("UNIPROXY_PRODUCTION_CHECKOUT_ENABLED");
  }
  return {
    configurationValid: problems.length === 0,
    invoiceCreationLocked: !isNowPaymentsProductionCheckoutEnabled(env),
    processingEnabled: isNowPaymentsProductionProcessingEnabled(env),
    problems,
  };
}

export function inspectNowPaymentsSandboxConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const problems: string[] = [];
  if (env.NOWPAYMENTS_ENABLED?.trim() !== "true") problems.push("NOWPAYMENTS_ENABLED");
  if (env.NOWPAYMENTS_ENVIRONMENT?.trim() !== "sandbox") problems.push("NOWPAYMENTS_ENVIRONMENT");
  if (!env.NOWPAYMENTS_SANDBOX_API_KEY?.trim()) problems.push("NOWPAYMENTS_SANDBOX_API_KEY");
  if (!env.NOWPAYMENTS_SANDBOX_IPN_SECRET?.trim()) problems.push("NOWPAYMENTS_SANDBOX_IPN_SECRET");
  if (readRequestTimeout(env) === null) problems.push("NOWPAYMENTS_REQUEST_TIMEOUT_MS");
  try {
    parseIpnCallback(env.NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL, sandboxIpnPath);
  } catch {
    problems.push("NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL");
  }
  return problems;
}

export function isNowPaymentsSandboxConfigured(): boolean {
  try {
    getNowPaymentsSandboxIpnCallbackUrl();
    return true;
  } catch {
    return false;
  }
}

function httpError(status: number): NowPaymentsError {
  if (status === 401 || status === 403) return new NowPaymentsError("authentication", status);
  if (status === 429) return new NowPaymentsError("rate_limit", status);
  if (status >= 500) return new NowPaymentsError("supplier_error", status);
  return new NowPaymentsError("request_failed", status);
}

function invalidAmount(key: string): NowPaymentsError {
  return key === "price_amount" ? invalidNowPaymentsResponse("price_amount_invalid") : new NowPaymentsError("invalid_response");
}

function exactDecimalFromJson(key: string, value: unknown, context?: { source?: string }): unknown {
  if (typeof value !== "number" || !exactAmountFields.has(key)) return value;
  const source = context?.source;
  const match = source && /^(0|[1-9]\d*)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(source);
  if (!match) throw invalidAmount(key);

  // Use the wire value before IEEE-754 rounding. Bound exponent expansion.
  const [, whole, fraction = "", exponent = "0"] = match;
  const shift = Number(exponent);
  const digits = whole + fraction;
  if (digits.length > 100 || !Number.isInteger(shift) || Math.abs(shift) > 100) {
    throw invalidAmount(key);
  }
  const point = whole.length + shift;
  const integer = (point > 0 ? digits.slice(0, point).padEnd(point, "0") : "0").replace(/^0+(?=\d)/, "");
  const decimal = point < 0 ? "0".repeat(-point) + digits : digits.slice(point);
  return decimal ? `${integer}.${decimal}` : integer;
}

async function requestJson(path: `/${string}`,
  method: "GET" | "POST",
  body?: string,
  expectedStatuses: readonly number[] = [200],
  expectedEnvironment?: NowPaymentsEnvironment,
): Promise<unknown> {
  const { environment, apiKey, timeoutMs } = requestConfiguration();
  
  if (
    expectedEnvironment !== undefined &&
    environment !== expectedEnvironment
  ) {
    throw new NowPaymentsError("configuration");
  }

  if (environment === "production") {
    if (method === "POST" && (expectedEnvironment !== "production" || !isNowPaymentsProductionCheckoutEnabled())) {
      throw new NowPaymentsError("production_locked");
    }
    if (expectedEnvironment !== "production" || !isNowPaymentsProductionProcessingEnabled()) {
      throw new NowPaymentsError("configuration");
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${apiBaseUrls[environment]}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        "x-api-key": apiKey,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body }),
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (!expectedStatuses.includes(response.status)) {
      void response.body?.cancel().catch(() => {});
      if (response.ok) throw invalidNowPaymentsResponse(`http_${response.status}`, response.status);
      throw httpError(response.status);
    }

    return JSON.parse(await readBoundedUtf8(response, 256 * 1024, controller.signal), exactDecimalFromJson);
  } catch (error) {
    if (error instanceof NowPaymentsError) throw error;
    if (controller.signal.aborted) throw new NowPaymentsError("timeout");
    if (error instanceof SyntaxError) throw invalidNowPaymentsResponse("json_invalid");
    throw new NowPaymentsError("network");
  } finally {
    clearTimeout(timeout);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPaymentIdentifier(value: unknown): value is PaymentIdentifier {
  return (typeof value === "string" && value.trim().length > 0 && value.trim() === value)
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function isDecimalAmount(value: unknown): value is DecimalAmount {
  return (typeof value === "string" && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))
    || (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

function isPaymentStatus(value: unknown): value is PaymentStatus {
  return paymentStatuses.some((status) => status === value);
}

function isCurrency(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9]{2,20}$/.test(value);
}

function validateUrl(value: unknown, protocols: readonly string[]): value is string {
  if (!isNonemptyString(value)) return false;
  try {
    return protocols.includes(new URL(value).protocol) && new URL(value).username === "" && new URL(value).password === "";
  } catch {
    return false;
  }
}

function validateInvoiceInput(input: CreateNowPaymentsInvoiceInput): void {
  if (!isRecord(input) || !Number.isSafeInteger(input.priceAmountCents) || input.priceAmountCents < 1
    || !isCurrency(input.priceCurrency)
    || (input.payCurrency !== undefined && !isCurrency(input.payCurrency))
    || (input.orderId !== undefined && !isNonemptyString(input.orderId))
    || (input.orderDescription !== undefined && !isNonemptyString(input.orderDescription))
    || (input.ipnCallbackUrl !== undefined && !validateUrl(input.ipnCallbackUrl, ["http:", "https:"]))
    || (input.successUrl !== undefined && !validateUrl(input.successUrl, ["http:", "https:"]))
    || (input.cancelUrl !== undefined && !validateUrl(input.cancelUrl, ["http:", "https:"]))
    || (input.isFixedRate !== undefined && typeof input.isFixedRate !== "boolean")
    || (input.isFeePaidByUser !== undefined && typeof input.isFeePaidByUser !== "boolean")) {
    throw new NowPaymentsError("invalid_request");
  }
}

function formatCentsAsDecimal(cents: number): string {
  const amount = String(cents).padStart(3, "0");
  return `${amount.slice(0, -2)}.${amount.slice(-2)}`;
}

function invoiceRequestBody(input: CreateNowPaymentsInvoiceInput): string {
  const fields = JSON.stringify({
    price_currency: input.priceCurrency,
    ...(input.payCurrency === undefined ? {} : { pay_currency: input.payCurrency }),
    ...(input.orderId === undefined ? {} : { order_id: input.orderId }),
    ...(input.orderDescription === undefined ? {} : { order_description: input.orderDescription }),
    ...(input.ipnCallbackUrl === undefined ? {} : { ipn_callback_url: input.ipnCallbackUrl }),
    ...(input.successUrl === undefined ? {} : { success_url: input.successUrl }),
    ...(input.cancelUrl === undefined ? {} : { cancel_url: input.cancelUrl }),
    ...(input.isFixedRate === undefined ? {} : { is_fixed_rate: input.isFixedRate }),
    ...(input.isFeePaidByUser === undefined ? {} : { is_fee_paid_by_user: input.isFeePaidByUser }),
  });
  return `{"price_amount":${formatCentsAsDecimal(input.priceAmountCents)},${fields.slice(1)}`;
}

function requiredInvoiceField<T>(value: Record<string, unknown>, key: InvoiceField, isValid: (field: unknown) => field is T): T {
  const field = value[key];
  if (field === undefined || field === null) throw invalidNowPaymentsResponse(`${key}_missing`);
  if (!isValid(field)) throw invalidNowPaymentsResponse(`${key}_invalid`);
  return field;
}

function readInvoice(value: unknown): NowPaymentsInvoice {
  if (!isRecord(value)) throw invalidNowPaymentsResponse("body_invalid");

  // NOWPayments returns null, or leaves the field out, when the customer picks the currency on the hosted page.
  const payCurrency = value.pay_currency === undefined || value.pay_currency === "" ? null : value.pay_currency;
  if (payCurrency !== null && !isCurrency(payCurrency)) throw invalidNowPaymentsResponse("pay_currency_invalid");

  return {
    id: String(requiredInvoiceField(value, "id", isPaymentIdentifier)),
    invoice_url: requiredInvoiceField(value, "invoice_url", (field): field is string => validateUrl(field, ["https:"])),
    price_amount: requiredInvoiceField(value, "price_amount",
      (field): field is string => typeof field === "string" && isDecimalAmount(field)),
    price_currency: requiredInvoiceField(value, "price_currency", isCurrency),
    pay_currency: payCurrency,
  };
}

function optionalField<T>(
  value: Record<string, unknown>,
  key: string,
  isValid: (field: unknown) => field is T,
): T | undefined {
  if (!Object.prototype.hasOwnProperty.call(value, key)) return undefined;
  const field = value[key];
  if (!isValid(field)) throw new NowPaymentsError("invalid_response");
  return field;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableAmount(value: unknown): value is DecimalAmount | null {
  return value === null || isDecimalAmount(value);
}

function isNullableIdentifier(value: unknown): value is PaymentIdentifier | null {
  return value === null || isPaymentIdentifier(value);
}

function readPaymentStatus(value: unknown): NowPaymentsPaymentStatus {
  if (!isRecord(value) || !isPaymentIdentifier(value.payment_id) || !isPaymentStatus(value.payment_status)) {
    throw new NowPaymentsError("invalid_response");
  }

  const payment: NowPaymentsPaymentStatus = {
    payment_id: value.payment_id,
    payment_status: value.payment_status,
  };
  const fields = {
    invoice_id: optionalField(value, "invoice_id", isNullableIdentifier),
    pay_address: optionalField(value, "pay_address", isNullableString),
    payin_extra_id: optionalField(value, "payin_extra_id", isNullableString),
    price_amount: optionalField(value, "price_amount", isDecimalAmount),
    price_currency: optionalField(value, "price_currency", isNonemptyString),
    pay_amount: optionalField(value, "pay_amount", isNullableAmount),
    actually_paid: optionalField(value, "actually_paid", isNullableAmount),
    pay_currency: optionalField(value, "pay_currency", isNonemptyString),
    order_id: optionalField(value, "order_id", isNullableString),
    order_description: optionalField(value, "order_description", isNullableString),
    purchase_id: optionalField(value, "purchase_id", isNullableIdentifier),
    parent_payment_id: optionalField(value, "parent_payment_id", isNullableIdentifier),
    outcome_amount: optionalField(value, "outcome_amount", isNullableAmount),
    outcome_currency: optionalField(value, "outcome_currency", (field): field is string | null => field === null || isCurrency(field)),
  };

  for (const [key, field] of Object.entries(fields)) {
    if (field !== undefined) Object.assign(payment, { [key]: field });
  }

  if (Object.prototype.hasOwnProperty.call(value, "payment_extra_ids")) {
    if (!Array.isArray(value.payment_extra_ids) || !value.payment_extra_ids.every(isPaymentIdentifier)) {
      throw new NowPaymentsError("invalid_response");
    }
    payment.payment_extra_ids = value.payment_extra_ids;
  }

  return payment;
}

export async function createNowPaymentsInvoice(input: CreateNowPaymentsInvoiceInput, expectedEnvironment?: NowPaymentsEnvironment): Promise<NowPaymentsInvoice> {
  validateInvoiceInput(input);
  if (expectedEnvironment === "production" && input.ipnCallbackUrl !== getNowPaymentsProductionIpnCallbackUrl()) {
    throw new NowPaymentsError("configuration");
  }
  // The documentation shows 201. The body is validated in full, so a 200 is equally safe to accept.
  const response = await requestJson("/invoice", "POST", invoiceRequestBody(input), [200, 201], expectedEnvironment);
  return readInvoice(response);
}

export async function getNowPaymentsPaymentStatus(
  paymentId: PaymentIdentifier,
  expectedEnvironment?: NowPaymentsEnvironment,
): Promise<NowPaymentsPaymentStatus> {
  if (!isPaymentIdentifier(paymentId) || paymentId === "." || paymentId === "..") {
    throw new NowPaymentsError("invalid_request");
  }

  const response = await requestJson(
    `/payment/${encodeURIComponent(String(paymentId))}`,
    "GET",
    undefined,
    [200],
    expectedEnvironment,
  );

  return readPaymentStatus(response);
}
