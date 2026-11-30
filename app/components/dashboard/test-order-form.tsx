"use client";

import { useActionState, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function TestOrderForm({ selection, idempotencyKey, createOrderAction, children }: {
  selection: string;
  idempotencyKey: string;
  createOrderAction: (state: { error: string }, form: FormData) => Promise<{ error: string }>;
  children: ReactNode;
}) {
  const [key] = useState(idempotencyKey);
  const [state, action] = useActionState(createOrderAction, { error: "" });

  return (
    <form action={action}>
      <input type="hidden" name="selection" value={selection} />
      <input type="hidden" name="idempotencyKey" value={key} />
      {state.error && <p className="surface dash-order-error" role="alert">{state.error}</p>}
      {children}
    </form>
  );
}

export function TestOrderSubmit() {
  const { pending } = useFormStatus();
  return (
    <button className="button button--primary" type="submit" disabled={pending}>
      {pending ? "Creating test order…" : "Create test order"}
    </button>
  );
}
