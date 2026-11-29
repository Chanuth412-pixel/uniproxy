import type { Metadata } from "next";
import { PricingTabs } from "../../components/catalog/pricing-tabs";
import { DashboardContent, DashboardHeading } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { getPricingProducts } from "../../lib/catalog/catalog.server";

export const metadata: Metadata = { title: dashboardLinks.buy.label };

function PricingOptions() {
  const tabs = getPricingProducts().map((product) => ({ product }));

  return (
    <div className="catalog-page dash-catalog">
      <PricingTabs tabs={tabs} checkoutPath="/dashboard/buy/checkout" dashboard />
    </div>
  );
}

export default function BuyProxiesPage() {
  return (
    <>
      <DashboardHeading title="Choose your proxy plan" description="Compare Datacenter and IPv6 packages. Prices are estimates in USD." />
      <DashboardContent render={PricingOptions} />
    </>
  );
}
