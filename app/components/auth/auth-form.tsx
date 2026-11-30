"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { authenticate } from "../../lib/auth/actions";
import { isNewPassword, isPasswordInput, maximumPasswordLength, minimumPasswordLength } from "../../lib/auth/credentials";
import { Icon } from "../ui";

export type AuthMode = "login" | "register";

const passwordLengthLabel = `${minimumPasswordLength}–${maximumPasswordLength} characters`;

function PasswordGuidance({ password, id }: { password: string; id: string }) {
  const checks = [
    { label: passwordLengthLabel, met: isNewPassword(password) },
    { label: "Uppercase and lowercase letters", met: password !== password.toLowerCase() && password !== password.toUpperCase(), optional: true },
    { label: "A number", met: /[0-9]/.test(password), optional: true },
    { label: "A symbol such as ! or @", met: /[^a-z0-9\s]/i.test(password), optional: true },
  ];

  return (
    <ul className="auth-password-rules" id={id} aria-label="Password guidance">
      {checks.map(({ label, met, optional }) => (
        <li key={label} data-met={met}>
          {met ? <Icon name="checkCircle" /> : <span className="auth-rule-dot" aria-hidden="true" />}
          <span>{label}{optional && <small> (optional)</small>}<span className="sr-only">, {met ? "met" : "not met"}</span></span>
        </li>
      ))}
    </ul>
  );
}

export function AuthForm({ mode, recoveryLink }: { mode: AuthMode; recoveryLink?: ReactNode }) {
  const prefix = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [authError, setAuthError] = useState("");
  const register = mode === "register";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authPending) return;

    const validPassword = register ? isNewPassword(password) : isPasswordInput(password);
    if (!validPassword) {
      setAuthError(register ? `Use ${passwordLengthLabel} for your password.` : "Enter a valid email and password.");
      return;
    }

    setAuthError("");
    setAuthPending(true);
    void authenticate(mode, { email, password, checkoutSearch: window.location.search }).then((result) => {
      if (result.ok) {
        window.location.replace(result.href);
      } else {
        setAuthError(result.message);
        setAuthPending(false);
      }
    }).catch(() => {
      setAuthError("Authentication is temporarily unavailable. Try again shortly.");
      setAuthPending(false);
    });
  }

  // Credentials are sent through the Server Action. The unnamed inputs are omitted from native submissions.
  return (
    <form className="auth-form" method="post" noValidate onSubmit={submit}>
      <div className="auth-field">
        <label htmlFor={`${prefix}-email`}>Email</label>
        <input id={`${prefix}-email`} type="email" inputMode="email" autoComplete="email"
          placeholder="you@example.com" value={email} required onChange={(event) => setEmail(event.target.value)} />
      </div>
      <div className="auth-field">
        <div className="auth-field-heading">
          <label htmlFor={`${prefix}-password`}>Password</label>
          {recoveryLink}
        </div>
        <div className="auth-password-input">
          <input id={`${prefix}-password`} type={passwordVisible ? "text" : "password"}
            autoComplete={register ? "new-password" : "current-password"} minLength={register ? minimumPasswordLength : undefined}
            autoCapitalize="none" spellCheck={false} placeholder={register ? "Choose a password" : "Your password"}
            value={password} required aria-describedby={register ? `${prefix}-password-rules` : undefined}
            onChange={(event) => setPassword(event.target.value)} />
          <button type="button" className="auth-visibility" aria-label={passwordVisible ? "Hide password" : "Show password"}
            aria-controls={`${prefix}-password`} onClick={() => setPasswordVisible((current) => !current)}>
            <Icon name={passwordVisible ? "eye" : "eyeOff"} />
          </button>
        </div>
        {register && <PasswordGuidance password={password} id={`${prefix}-password-rules`} />}
      </div>
      <button type="submit" className="button button--primary auth-submit">{register ? "Create account" : "Log in"}</button>
      {authPending && <p className="auth-action-status" role="status">Please wait…</p>}
      {authError && <p className="auth-action-error" role="alert">{authError}</p>}
    </form>
  );
}
