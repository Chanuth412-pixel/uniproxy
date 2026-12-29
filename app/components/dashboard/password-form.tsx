"use client";

import { useActionState } from "react";
import { changePassword } from "../../lib/auth/actions";
import { maximumPasswordLength, minimumPasswordLength } from "../../lib/auth/credentials";

export function PasswordForm() {
  const [state, submit, pending] = useActionState(changePassword, null);

  return <form action={submit} className="dash-password-form">
    <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" maxLength={maximumPasswordLength} required /></label>
    <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={minimumPasswordLength} maxLength={maximumPasswordLength} required /></label>
    <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={minimumPasswordLength} maxLength={maximumPasswordLength} required /></label>
    {state && <p role={state.ok ? "status" : "alert"}>{state.message}</p>}
    <button type="submit" className="button button--secondary" disabled={pending}>{pending ? "Changing password…" : "Change password"}</button>
  </form>;
}
