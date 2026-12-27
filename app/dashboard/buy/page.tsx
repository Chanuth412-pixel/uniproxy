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
      Pricing is temporarily unavailable. Please check back shortly.
    </p>;
  }
  const tabs = catalog.products.map((product) => ({ product }));

  return (
    <div className="catalog-page dash-catalog">
      {tabs.length
        ? <>
          <PricingTabs tabs={tabs} checkoutPath="/dashboard/buy/checkout" dashboard />
          {catalog.freshness === "stale" && <p className="catalog-pricing-source" role="status">
            These prices may be out of date. Please check back for current prices before continuing.
          </p>}
        </>
        : <p className="surface config-unavailable" role="status">No packages are available right now.</p>}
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
