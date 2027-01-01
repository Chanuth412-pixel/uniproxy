"use server";

import { redirect } from "next/navigation";
import { getTrustedInvoiceUrl } from "../payments/invoice-service.server";
import { createHostedCheckout, createSandboxCheckout } from "./sandbox-checkout.server";

export type SandboxCheckoutState = { error: string };

export async function startSandboxCheckout(
  customerId: string,
  _previousState: SandboxCheckoutState,
  form: FormData,
): Promise<SandboxCheckoutState> {
  return handleCheckout(await createSandboxCheckout(form, undefined, { customerId }), form, "sandbox invoice");
}

export async function startProductionCheckout(
  customerId: string,
  _previousState: SandboxCheckoutState,
  form: FormData,
): Promise<SandboxCheckoutState> {
  return handleCheckout(await createHostedCheckout("PRODUCTION", form, { customerId }), form, "payment invoice");
}

function handleCheckout(result: Awaited<ReturnType<typeof createHostedCheckout>>, form: FormData, invoiceLabel: string): SandboxCheckoutState {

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
      return { error: `The ${invoiceLabel} link is unavailable.` };
    }
    case "in_progress":
      return { error: `Your ${invoiceLabel} is being prepared. Try again shortly.` };
    case "unknown":
      return { error: `We could not confirm your ${invoiceLabel}. Check Payment History before starting another checkout.` };
    case "rejected":
      return { error: `The ${invoiceLabel} could not be created.` };
    case "not_payable":
      return { error: "This invoice can no longer be opened. Check Payment History for the latest status." };
  }
}
