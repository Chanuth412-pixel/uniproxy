"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireUser } from "../auth/authorization.server";
import { pricingCatalog } from "../catalog/catalog.server";
import { readCatalogSource } from "../catalog/catalog-source.server";
import { isCustomerTesting } from "../customer-mode.server";
import { getDatabase } from "../db.server";
import { readOrderRequest, validateOrderRequest } from "./order-request";
import { findOrderSubmission, saveTestOrder } from "./order-store";

export async function createTestOrder(checkoutCustomerId: string, _state: { error: string }, form: FormData): Promise<{ error: string }> {
  if (!isCustomerTesting()) return { error: "Order submission is unavailable." };
  const user = await requireUser("/dashboard");
  if (user.role !== "CUSTOMER") return { error: "Only customer accounts can create test orders." };
  if (user.id !== checkoutCustomerId) return { error: "Your account changed. Reopen the checkout preview to place a test order." };
  if (readCatalogSource() !== "temporary") {
    return { error: "Live catalog previews cannot create test orders. Test orders are only available from the temporary catalog." };
  }

  const request = readOrderRequest(form, "supplier");
  if ("error" in request) return request;

  let id: string;
  try {
    const db = getDatabase();
    const previous = await findOrderSubmission(db, user.id, request);
    if (previous) {
      if ("error" in previous) return previous;
      id = previous.id;
    } else {
      const validated = validateOrderRequest(request, pricingCatalog);
      if (!validated.order) return { error: validated.error };
      if (request.product === "datacenter") {
        const { validateDatacenterCheckoutAvailability } = await import("./datacenter-checkout.server");
        const availability = await validateDatacenterCheckoutAvailability(form, pricingCatalog);
        if (!availability.ok) return { error: availability.error };
      }
      const result = await saveTestOrder(db, user.id, request, validated.order);
      if ("error" in result) return result;
      id = result.id;
    }
  } catch (error) {
    unstable_rethrow(error);
    return { error: "Your test order could not be confirmed. Try submitting this checkout again." };
  }

  revalidatePath("/dashboard/orders");
  revalidatePath("/dashboard");
  redirect(`/dashboard/orders/${id}`);
}
