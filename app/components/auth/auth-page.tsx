import Image from "next/image";
import { Suspense } from "react";
import mascot from "../../../public/uni-network.webp";
import { getCheckoutContext } from "../../lib/catalog/checkout-context.server";
import { accountHref, toCheckoutQuery, type CheckoutParameters } from "../../lib/catalog/checkout-link";
import { formatTotal, getOfferTitle } from "../../lib/catalog/pricing";
import { Brand, Icon, PageLink } from "../ui";
import { AuthForm, type AuthMode } from "./auth-form";

const screens: Record<AuthMode, { title: string; description: string }> = {
  login: { title: "Welcome back", description: "Log in to your UniProxy account." },
  register: { title: "Create your account", description: "Enter your email and choose a password." },
  recovery: { title: "Reset your password", description: "Enter the email address for your UniProxy account." },
};

type AuthPageProps = { mode: AuthMode; searchParams: Promise<CheckoutParameters> };

async function AccountPanel({ mode, searchParams }: AuthPageProps) {
  const context = getCheckoutContext(toCheckoutQuery(await searchParams));
  const query = context?.query;
  const login = accountHref("/login", query);
  const register = accountHref("/register", query);

  return (
    <>
      {context && (
        <aside className="auth-selection" aria-label="Your checkout selection">
          <Icon name="cart" />
          <div>
            <strong>{context.product.name}</strong>
            <p>{getOfferTitle(context.selection.variant, context.selection.offer)} · {formatTotal(context.selection.quote.totalCents)}</p>
            <PageLink href={`/checkout-preview?${context.query}`} className="auth-link">Return to checkout</PageLink>
          </div>
        </aside>
      )}
      <AuthForm mode={mode} recoveryHref={accountHref("/forgot-password", query)} />
      <div className="auth-switch">
        {mode === "login" && <p>New to UniProxy? <PageLink href={register} className="auth-link">Sign up</PageLink></p>}
        {mode === "register" && <p>Already have an account? <PageLink href={login} className="auth-link">Log in</PageLink></p>}
        {mode === "recovery" && <p><PageLink href={login} className="auth-link">Back to login</PageLink></p>}
      </div>
    </>
  );
}

export function AuthPage({ mode, searchParams }: AuthPageProps) {
  const { title, description } = screens[mode];
  return (
    <div className="auth-frame">
      <div className="auth-mascot" aria-hidden="true">
        <Image src={mascot} alt="" sizes="340px" />
      </div>
      <section className="auth-card surface" aria-labelledby="auth-heading">
        <Brand />
        <header className="auth-heading">
          <h1 id="auth-heading">{title}</h1>
          <p>{description}</p>
        </header>
        <p id="auth-preview-notice" className="auth-notice">
          <Icon name="shield" />
          <span><strong>Authentication preview.</strong> Account services are pending. Use sample credentials to try the form.</span>
        </p>
        <Suspense fallback={<p className="auth-loading" role="status">Loading the account form…</p>}>
          <AccountPanel mode={mode} searchParams={searchParams} />
        </Suspense>
      </section>
    </div>
  );
}
