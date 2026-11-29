"use client";

import { authenticate } from "../../lib/auth/actions";

import { useId, useRef, useState, type FormEvent } from "react";
import { Icon, PageLink } from "../ui";

export type AuthMode = "login" | "register" | "recovery";

const submitLabels: Record<AuthMode, string> = {
  login: "Log in",
  register: "Create account",
  recovery: "Request reset link",
};

const confirmation: Record<AuthMode, string> = {
  login: "Details validated locally. Account access is in preview.",
  register: "Details validated locally. Account creation is in preview.",
  recovery: "Email validated locally. Reset email delivery is unavailable in this preview.",
};

function PasswordGuidance({ password, id }: { password: string; id: string }) {
  const checks = [
    { label: "At least 8 characters", met: Array.from(password).length >= 8 },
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

export function AuthForm({ mode, recoveryHref }: { mode: AuthMode; recoveryHref: string }) {
  const prefix = useId();
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [authError, setAuthError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [validated, setValidated] = useState(false);
  const register = mode === "register";
  const hasPassword = mode !== "recovery";

  const emailError = !email.trim() ? "Enter your email address."
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? "Enter a valid email address."
    : undefined;
  const passwordError = !hasPassword ? undefined : !password ? "Enter your password."
    : register && Array.from(password).length < 8 ? "Use at least 8 characters."
    : undefined;
  const showEmailError = attempted && Boolean(emailError);
  const showPasswordError = attempted && Boolean(passwordError);
  const passwordDescription = [
    showPasswordError && `${prefix}-password-error`,
    register && `${prefix}-password-rules`,
  ].filter(Boolean).join(" ") || undefined;

  function submitLiveAuthentication() {
    if (mode === "recovery") return false;
    if (authPending) return true;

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
    return true;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLiveAuthentication()) return;
    if (emailError || passwordError) {
      setAttempted(true);
      setValidated(false);
      if (emailError) emailField.current?.focus();
      else passwordField.current?.focus();
      return;
    }
    setAttempted(false);
    setValidated(true);
    setPassword("");
    setPasswordVisible(false);
  }

  return (
    <>
      {/* Unnamed preview fields keep credentials out of a native form submission. */}
      <form className="auth-form" method="post" noValidate onSubmit={submit} aria-describedby="auth-preview-notice">
        <div className="auth-field">
          <label htmlFor={`${prefix}-email`}>Email</label>
          <input ref={emailField} id={`${prefix}-email`} type="email" inputMode="email" autoComplete="email"
            placeholder="you@example.com" value={email} required
            aria-invalid={showEmailError || undefined}
            aria-describedby={showEmailError ? `${prefix}-email-error` : undefined}
            onChange={(event) => { setEmail(event.target.value); setValidated(false); }} />
          {showEmailError && <p id={`${prefix}-email-error`} className="auth-error">{emailError}</p>}
        </div>
        {hasPassword && (
          <div className="auth-field">
            <div className="auth-field-heading">
              <label htmlFor={`${prefix}-password`}>Password</label>
              {mode === "login" && <PageLink href={recoveryHref} className="auth-link">Forgot password?</PageLink>}
            </div>
            <div className="auth-password-input">
              <input ref={passwordField} id={`${prefix}-password`} type={passwordVisible ? "text" : "password"}
                autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined}
                autoCapitalize="none" spellCheck={false} placeholder={register ? "Choose a password" : "Your password"}
                value={password} required aria-invalid={showPasswordError || undefined} aria-describedby={passwordDescription}
                onChange={(event) => { setPassword(event.target.value); setValidated(false); }} />
              <button type="button" className="auth-visibility" aria-label={passwordVisible ? "Hide password" : "Show password"}
                aria-controls={`${prefix}-password`} onClick={() => setPasswordVisible((current) => !current)}>
                <Icon name={passwordVisible ? "eye" : "eyeOff"} />
              </button>
            </div>
            {showPasswordError && <p id={`${prefix}-password-error`} className="auth-error">{passwordError}</p>}
            {register && <PasswordGuidance password={password} id={`${prefix}-password-rules`} />}
          </div>
        )}
        {hasPassword && (
          <label className="auth-checkbox">
            <input type="checkbox" />
            <span>{register ? "Send me UniProxy updates and offers" : "Remember this device"}</span>
          </label>
        )}
        <button type="submit" className="button button--primary auth-submit">{submitLabels[mode]}</button>
      {authPending && <p className="auth-action-status" role="status">Please wait…</p>}
      {authError && <p className="auth-action-error" role="alert">{authError}</p>}
    </form>
      <div role="status">{validated && <p className="auth-result"><Icon name="checkCircle" />{confirmation[mode]}</p>}</div>
    </>
  );
}
