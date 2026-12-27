import Image from "next/image";
import { unstable_rethrow } from "next/navigation";
import { cache, Suspense, type ReactNode } from "react";
import mascot from "../../../public/uni-network.webp";
import { readCheckoutSelection, toCheckoutQuery, type CheckoutParameters } from "../../lib/catalog/checkout-params";
import { getCheckoutContext } from "../../lib/catalog/checkout-context.server";
import { getCheckoutCatalog } from "../../lib/catalog/catalog-source.server";
import { formatTotal, getOfferTitle } from "../../lib/catalog/pricing";
import { contactHref } from "../home/content";
import { Brand, Icon, PageLink } from "../ui";
import { AuthForm, type AuthMode } from "./auth-form";

type AuthPageMode = AuthMode | "recovery";

const screens: Record<AuthPageMode, { title: string; description: string }> = {
  login: { title: "Welcome back", description: "Log in to your UniProxy account." },
  register: { title: "Create your account", description: "Enter your email and choose a password." },
  recovery: { title: "Password recovery", description: "Password recovery is currently unavailable." },
};

type AuthPageProps = { mode: AuthPageMode; searchParams: Promise<CheckoutParameters> };

const readAccountSelection = cache(async (searchParams: AuthPageProps["searchParams"]) =>
  readCheckoutSelection(toCheckoutQuery(await searchParams)),
);

async function AccountCheckoutSummary({ searchParams }: Pick<AuthPageProps, "searchParams">) {
  const selection = await readAccountSelection(searchParams);
  if (!selection) return null;

  let summary: { name: string; offerTitle: string; total: string; href: string; quoteChanged: boolean };
  try {
    const catalog = await getCheckoutCatalog();
    if (!catalog.catalog) return null;
    const context = getCheckoutContext(selection.query, catalog.catalog, catalog.source);
    if (!context) return null;

    const { variant, offer, quote } = context.selection;
    summary = {
      name: context.product.name,
      offerTitle: getOfferTitle(variant, offer),
      total: formatTotal(quote.totalCents),
      href: `/checkout-preview?${context.query}`,
      quoteChanged: context.quoteNeedsConfirmation,
    };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }

  return (
    <aside className="auth-selection" aria-label="Your checkout selection">
      <Icon name="cart" />
      <div>
        <strong>{summary.name}</strong>
        <p>{summary.offerTitle} · {summary.total}</p>
        {summary.quoteChanged && <p role="status">The catalog price changed. Review and confirm the updated quote.</p>}
        <PageLink href={summary.href} className="auth-link">Review current checkout price</PageLink>
      </div>
    </aside>
  );
}

async function CheckoutAwareLink({ href, searchParams, children }: Pick<AuthPageProps, "searchParams"> & {
  href: string;
  children: ReactNode;
}) {
  const selection = await readAccountSelection(searchParams);
  return <PageLink href={selection ? `${href}?${selection.query}` : href} className="auth-link">{children}</PageLink>;
}

function AccountSwitch({ mode, searchParams }: AuthPageProps) {
  return (
    <div className="auth-switch">
      <Suspense fallback={<p role="status">Loading account links…</p>}>
        {mode === "login" && <p>New to UniProxy? <CheckoutAwareLink href="/register" searchParams={searchParams}>Sign up</CheckoutAwareLink></p>}
        {mode === "register" && <p>Already have an account? <CheckoutAwareLink href="/login" searchParams={searchParams}>Log in</CheckoutAwareLink></p>}
        {mode === "recovery" && <p><CheckoutAwareLink href="/login" searchParams={searchParams}>Back to login</CheckoutAwareLink></p>}
      </Suspense>
    </div>
  );
}

export function AuthPage({ mode, searchParams }: AuthPageProps) {
  const { title, description } = screens[mode];
  const recoveryLink = mode === "login" ? (
    <Suspense fallback={null}>
      <CheckoutAwareLink href="/forgot-password" searchParams={searchParams}>Forgot password?</CheckoutAwareLink>
    </Suspense>
  ) : undefined;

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
        <Suspense fallback={null}>
          <AccountCheckoutSummary searchParams={searchParams} />
        </Suspense>
        {mode !== "recovery" && <AuthForm mode={mode} recoveryLink={recoveryLink} />}
        {mode === "recovery" && <p><PageLink href={contactHref}>Email support for help accessing your account</PageLink></p>}
        <AccountSwitch mode={mode} searchParams={searchParams} />
      </section>
    </div>
  );
}
