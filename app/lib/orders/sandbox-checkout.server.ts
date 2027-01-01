import "server-only";

import { readRequestUser } from "../auth/authorization.server";
import { getCheckoutCatalog } from "../catalog/catalog-source.server";
import { getDatabase } from "../db.server";
import { isCustomerTesting } from "../customer-mode.server";
import { createPaymentInvoice } from "../payments/invoice-service.server";
import { isNowPaymentsProductionCheckoutEnabled, isNowPaymentsSandboxConfigured } from "../payments/nowpayments.server";
import type { PaymentEnvironment } from "../../generated/prisma/client";
import { createPaymentWithAttempt, PaymentPersistenceError } from "../payments/payment-store.server";
import { checkDatacenterCountryStock } from "../supplier/datacenter-stock.server";
import { isOrderUuid } from "./order-request";
import { findOrderSubmission, savePayableOrder } from "./order-store";
import { validatePayableOrderRequest } from "./payable-order-request.server";

const checkoutDependencies = {
  readRequestUser, getCheckoutCatalog, getDatabase, findOrderSubmission, checkDatacenterCountryStock,
  savePayableOrder, createPaymentWithAttempt,
};

type CheckoutResult =
  | ({ orderId: string; paymentId: string } & Awaited<ReturnType<typeof createPaymentInvoice>>)
  | {
    status: "disabled" | "forbidden" | "catalog_unavailable" | "invalid_checkout" | "conflict" | "unavailable";
    error: string;
    orderId?: string;
    priceChanged?: true;
  };

export function isSandboxCheckoutEnabled(): boolean {
  return isCustomerTesting() && process.env.UNIPROXY_SANDBOX_CHECKOUT_ENABLED?.trim() === "true";
}

export function createSandboxCheckout(form: FormData, dependencies = checkoutDependencies, checkout?: { customerId: string }) {
  return createHostedCheckout("SANDBOX", form, checkout, dependencies);
}

export async function createHostedCheckout(
  environment: PaymentEnvironment,
  form: FormData,
  checkout?: { customerId: string },
  dependencies = checkoutDependencies,
): Promise<CheckoutResult> {
  const sandbox = environment === "SANDBOX";
  const checkoutLabel = sandbox ? "sandbox checkout" : "checkout";
  if (!(sandbox ? isSandboxCheckoutEnabled() : isNowPaymentsProductionCheckoutEnabled())) {
    return { status: "disabled", error: sandbox ? "Sandbox checkout is disabled." : "Payments are currently unavailable." };
  }

  let orderId: string | undefined;
  let paymentId: string | undefined;
  try {
    const customer = await dependencies.readRequestUser();
    if (customer?.role !== "CUSTOMER" || !isOrderUuid(customer.id)) {
      return { status: "forbidden", error: `Only signed-in customers can use ${checkoutLabel}.` };
    }
    if (checkout && customer.id !== checkout.customerId) {
      return { status: "forbidden", error: "Your account changed. Reopen the checkout preview to pay." };
    }
    if (sandbox && !isNowPaymentsSandboxConfigured()) {
      return { status: "unavailable", error: "Sandbox payments are unavailable." };
    }

    const current = await dependencies.getCheckoutCatalog();
    if (current.source !== "catproxies" || current.freshness !== "fresh" || !current.catalog) {
      return { status: "catalog_unavailable", error: "A fresh supplier catalog is unavailable. Refresh checkout and try again." };
    }
    const validated = validatePayableOrderRequest(form, current.catalog, environment);
    if ("error" in validated) {
      return {
        status: "invalid_checkout",
        error: typeof validated.error === "string" ? validated.error : "This checkout could not be validated.",
        ...("priceChanged" in validated && validated.priceChanged === true && { priceChanged: true as const }),
      };
    }

    const database = dependencies.getDatabase();
    const { request, order } = validated;
    let receipt: Awaited<ReturnType<typeof findOrderSubmission>> = null;
    if (request.product === "datacenter") {
      // A matching saved allocation already passed its stock check.
      receipt = await dependencies.findOrderSubmission(database, customer.id, request, order);
      if (!receipt) {
        const stock = await dependencies.checkDatacenterCountryStock(order.countryAllocation);
        if (!stock.ok) {
          return { status: stock.code === "stock_unavailable" ? "unavailable" : "invalid_checkout", error: stock.error };
        }
      }
    }
    receipt ??= await dependencies.savePayableOrder(database, customer.id, request, order);
    if ("error" in receipt) return { status: "conflict", error: receipt.error };
    orderId = receipt.id;

    // An order has one payment. Its server-generated ID keeps payment retries stable.
    const payment = await dependencies.createPaymentWithAttempt(database, customer, {
      environment,
      purpose: "ORDER_PAYMENT",
      orderId,
      expectedAmountCents: order.sellingPriceCents,
      idempotencyKey: orderId,
    });
    paymentId = payment.id;
    const attempt = payment.attempts.at(-1);
    if (!attempt) return { status: "unknown", orderId, paymentId };

    // The invoice service claims prepared attempts and returns existing outcomes on retries.
    const invoice = await createPaymentInvoice(database, customer, attempt.id, environment);
    return { ...invoice, orderId, paymentId };
  } catch (error) {
    if (error instanceof PaymentPersistenceError && error.code === "forbidden") {
      return { status: "forbidden", error: `Only signed-in customers can use ${checkoutLabel}.` };
    }
    if (orderId && paymentId) return { status: "unknown", orderId, paymentId };
    if (error instanceof PaymentPersistenceError && error.code === "conflict") {
      return { status: "conflict", error: "This order already has a conflicting payment.", orderId };
    }
    return { status: "unavailable", error: `${sandbox ? "Sandbox checkout" : "Checkout"} is temporarily unavailable. Retry this checkout.`, orderId };
  }
}
