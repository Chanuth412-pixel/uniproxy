"use server";

import { redirect } from "next/navigation";
import { getTrustedInvoiceUrl } from "../payments/invoice-service.server";
import { createSandboxCheckout } from "./sandbox-checkout.server";

export type SandboxCheckoutState = { error: string };

export async function startSandboxCheckout(
  customerId: string,
  _previousState: SandboxCheckoutState,
  form: FormData,
): Promise<SandboxCheckoutState> {
  const result = await createSandboxCheckout(form, undefined, { customerId });

  if ("error" in result) {
    if (result.priceChanged) {
      const selection = form.get("selection");
      if (typeof selection === "string") {
        const query = new URLSearchParams(selection);
        query.delete("quoted");
        redirect(`/dashboard/buy/checkout?${query}`);
      }
    }
    return { error: result.error };
  }

  switch (result.status) {
    case "created": {
      const invoiceUrl = getTrustedInvoiceUrl(result.invoiceUrl);
      if (invoiceUrl) redirect(invoiceUrl);
      return { error: "The sandbox invoice link is unavailable." };
    }
    case "in_progress":
      return { error: "Your sandbox invoice is being prepared. Try again shortly." };
    case "unknown":
      return { error: "We could not confirm your sandbox invoice. Check Payment History before starting another checkout." };
    case "rejected":
      return { error: "The sandbox invoice could not be created." };
    case "not_payable":
      return { error: "This invoice can no longer be opened. Check Payment History for the latest status." };
  }
}
