"use client";

import { useActionState, useState } from "react";
import type { SandboxCheckoutState } from "../../lib/orders/sandbox-checkout.actions";

export function SandboxPaymentForm({ selection, idempotencyKey, checkoutAction }: {
  selection: string;
  idempotencyKey: string;
  checkoutAction: (state: SandboxCheckoutState, form: FormData) => Promise<SandboxCheckoutState>;
}) {
  const [key] = useState(idempotencyKey);
  const [state, action, pending] = useActionState(checkoutAction, { error: "" });

  return (
    <form action={action} aria-busy={pending}>
      <input type="hidden" name="selection" value={selection} />
      <input type="hidden" name="idempotencyKey" value={key} />
      {state.error && <p className="surface dash-order-error" role="alert">{state.error}</p>}
      <button className="button button--primary" type="submit" disabled={pending}>
        {pending ? "Preparing sandbox payment…" : "Pay in sandbox"}
      </button>
    </form>
  );
}
