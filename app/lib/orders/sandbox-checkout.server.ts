import "server-only";

import { readRequestUser } from "../auth/authorization.server";
import { getCheckoutCatalog } from "../catalog/catalog-source.server";
import { getDatabase } from "../db.server";
import { createPaymentInvoice } from "../payments/invoice-service.server";
import { isNowPaymentsSandboxConfigured } from "../payments/nowpayments.server";
import { createPaymentWithAttempt, PaymentPersistenceError } from "../payments/payment-store.server";
import { isOrderUuid } from "./order-request";
import { savePayableOrder } from "./order-store";
import { validatePayableOrderRequest } from "./payable-order-request.server";

const checkoutDependencies = { readRequestUser, getCheckoutCatalog, getDatabase, savePayableOrder, createPaymentWithAttempt };

type SandboxCheckoutResult =
  | ({ orderId: string; paymentId: string } & Awaited<ReturnType<typeof createPaymentInvoice>>)
  | {
    status: "disabled" | "forbidden" | "catalog_unavailable" | "invalid_checkout" | "conflict" | "unavailable";
    error: string;
    orderId?: string;
  };

export async function createSandboxCheckout(
  form: FormData,
  dependencies = checkoutDependencies,
): Promise<SandboxCheckoutResult> {
  if (process.env.UNIPROXY_SANDBOX_CHECKOUT_ENABLED?.trim() !== "true") {
    return { status: "disabled", error: "Sandbox checkout is disabled." };
  }

  let orderId: string | undefined;
  let paymentId: string | undefined;
  try {
    const customer = await dependencies.readRequestUser();
    if (customer?.role !== "CUSTOMER" || !isOrderUuid(customer.id)) {
      return { status: "forbidden", error: "Only signed-in customers can use sandbox checkout." };
    }
    if (!isNowPaymentsSandboxConfigured()) {
      return { status: "unavailable", error: "Sandbox payments are unavailable." };
    }

    const current = await dependencies.getCheckoutCatalog();
    if (current.source !== "catproxies" || current.freshness !== "fresh" || !current.catalog) {
      return { status: "catalog_unavailable", error: "A fresh supplier catalog is unavailable. Refresh checkout and try again." };
    }
    const validated = validatePayableOrderRequest(form, current.catalog);
    if ("error" in validated) return { status: "invalid_checkout", error: validated.error };

    const database = dependencies.getDatabase();
    const receipt = await dependencies.savePayableOrder(database, customer.id, validated.request, validated.order);
    if ("error" in receipt) return { status: "conflict", error: receipt.error };
    orderId = receipt.id;

    // An order has one payment. Its server-generated ID keeps payment retries stable.
    const payment = await dependencies.createPaymentWithAttempt(database, customer, {
      environment: "SANDBOX",
      purpose: "ORDER_PAYMENT",
      orderId,
      expectedAmountCents: validated.order.sellingPriceCents,
      idempotencyKey: orderId,
    });
    paymentId = payment.id;
    const attempt = payment.attempts.at(-1);
    if (!attempt) return { status: "unknown", orderId, paymentId };

    // The invoice service claims prepared attempts and returns existing outcomes on retries.
    const invoice = await createPaymentInvoice(database, customer, attempt.id);
    return { ...invoice, orderId, paymentId };
  } catch (error) {
    if (error instanceof PaymentPersistenceError && error.code === "forbidden") {
      return { status: "forbidden", error: "Only signed-in customers can use sandbox checkout." };
    }
    if (orderId && paymentId) return { status: "unknown", orderId, paymentId };
    if (error instanceof PaymentPersistenceError && error.code === "conflict") {
      return { status: "conflict", error: "This order already has a conflicting payment.", orderId };
    }
    return { status: "unavailable", error: "Sandbox checkout is temporarily unavailable. Retry this checkout.", orderId };
  }
}
