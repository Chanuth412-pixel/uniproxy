import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountArea } from "../../components/auth/account-area";
import { ButtonLink } from "../../components/ui";
import { requireAdmin } from "../../lib/auth/authorization.server";

export const metadata: Metadata = { title: "Administration | UniProxy", robots: { index: false } };

async function AdminAccount() {
  const user = await requireAdmin();
  return (
    <AccountArea email={user.email} heading="Administrator account">
      <ButtonLink href="/dashboard">Buyer dashboard</ButtonLink>
    </AccountArea>
  );
}

export default function Admin() {
  return (
    <main id="main" className="catalog-page checkout-page">
      <div className="shell pricing-shell">
        <div className="catalog-title"><h1>Administration</h1></div>
        <Suspense fallback={<p role="status">Checking administrator access…</p>}>
          <AdminAccount />
        </Suspense>
      </div>
    </main>
  );
}
