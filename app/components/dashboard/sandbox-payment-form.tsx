"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { SandboxCheckoutState } from "../../lib/orders/sandbox-checkout.actions";
import { useDatacenterAllocationReady } from "../catalog/datacenter-allocation";

const SandboxPaymentStatus = createContext({ error: "", pending: false });

export function SandboxPaymentForm({ selection, idempotencyKey, checkoutAction, children }: {
  selection: string;
  idempotencyKey: string;
  checkoutAction: (state: SandboxCheckoutState, form: FormData) => Promise<SandboxCheckoutState>;
  children: ReactNode;
}) {
  const [key] = useState(idempotencyKey);
  const [state, action, pending] = useActionState(checkoutAction, { error: "" });

  return (
    <form action={action} aria-busy={pending}>
      <input type="hidden" name="selection" value={selection} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <SandboxPaymentStatus value={{ error: state.error, pending }}>{children}</SandboxPaymentStatus>
    </form>
  );
}

export function SandboxPaymentSubmit() {
  const { error, pending } = useContext(SandboxPaymentStatus);
  const formStatus = useFormStatus();
  const allocationReady = useDatacenterAllocationReady();
  return (
    <>
      {error && <p className="surface dash-order-error" role="alert">{error}</p>}
      <button className="button button--primary" type="submit" disabled={pending || formStatus.pending || !allocationReady}>
        {pending ? "Preparing sandbox payment…" : "Pay in sandbox"}
      </button>
    </>
  );
}
