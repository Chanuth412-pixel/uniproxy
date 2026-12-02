import type { Metadata } from "next";
import { Suspense } from "react";
import { PricingTabs } from "../../components/catalog/pricing-tabs";
import { DashboardContent, DashboardHeading, DashboardLoadingStatus } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { getStorefrontCatalog } from "../../lib/catalog/catalog-source.server";

export const metadata: Metadata = { title: dashboardLinks.buy.label };

async function PricingOptions() {
  const catalog = await getStorefrontCatalog();
  if (!catalog.products) {
    return <p className="surface config-unavailable" role="status">
      The live catalog is temporarily unavailable. Temporary packages are not being substituted.
    </p>;
  }
  const tabs = catalog.products.map((product) => ({ product }));

  return (
    <div className="catalog-page dash-catalog">
      {tabs.length
        ? <>
          <PricingTabs tabs={tabs} checkoutPath="/dashboard/buy/checkout" dashboard catalogSource={catalog.source} />
          <p className="catalog-pricing-source">{catalog.source === "catproxies"
            ? `Live supplier catalog · provisional price preview${catalog.freshness === "stale" ? " · checkout requires fresh data" : ""}`
            : "Temporary catalog · test orders only"}</p>
        </>
        : <p className="surface config-unavailable" role="status">There are no packages available in the selected catalog.</p>}
    </div>
  );
}

export default function BuyProxiesPage() {
  return (
    <>
      <DashboardHeading title="Choose your proxy plan" description="Compare Datacenter and IPv6 packages. Prices are estimates in USD." />
      <DashboardContent render={() => <Suspense fallback={<DashboardLoadingStatus>Loading pricing packages…</DashboardLoadingStatus>}>
        <PricingOptions />
      </Suspense>} />
    </>
  );
}
