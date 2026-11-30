import { unstable_rethrow } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { AccountLinks } from "../components/auth/account-links";
import { SiteFooter } from "../components/home/site-footer";
import { SiteHeader } from "../components/home/site-header";
import { SupportWidget } from "../components/support/support-widget";
import { readRequestUser } from "../lib/auth/authorization.server";

async function HeaderAccountLinks({ mobile }: { mobile?: boolean }) {
  const user = await readRequestUser().catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  return <AccountLinks mobile={mobile} role={user?.role ?? null} />;
}

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader
        desktopAccount={<Suspense fallback={null}><HeaderAccountLinks /></Suspense>}
        mobileAccount={<Suspense fallback={null}><HeaderAccountLinks mobile /></Suspense>}
      />
      {children}
      <SiteFooter />
      <SupportWidget />
    </>
  );
}
