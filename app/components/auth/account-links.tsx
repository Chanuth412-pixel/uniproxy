"use client";

import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { accountHref } from "../../lib/catalog/checkout-link";
import { Icon, PageLink } from "../ui";

type AccountLinkProps = { mobile?: boolean; onNavigate: () => void };

function AccountAnchors({ mobile, onNavigate, selection }: AccountLinkProps & { selection?: Pick<URLSearchParams, "getAll"> }) {
  return (
    <>
      <PageLink className={mobile ? "button button--secondary" : "nav-link desktop-account"}
        href={accountHref("/register", selection)} onClick={onNavigate}>
        Sign up
      </PageLink>
      <PageLink className={`button button--primary${mobile ? "" : " desktop-account"}`}
        href={accountHref("/login", selection)} onClick={onNavigate}>
        Login <Icon name="arrow" />
      </PageLink>
    </>
  );
}

function CheckoutAccountAnchors(props: AccountLinkProps) {
  const selection = useSearchParams();
  return <AccountAnchors {...props} selection={selection} />;
}

function AccountLinksForPage(props: AccountLinkProps) {
  const pathname = usePathname();
  return pathname === "/checkout-preview" ? <CheckoutAccountAnchors {...props} /> : <AccountAnchors {...props} />;
}

export function AccountLinks(props: AccountLinkProps) {
  return (
    <Suspense fallback={<AccountAnchors {...props} />}>
      <AccountLinksForPage {...props} />
    </Suspense>
  );
}
