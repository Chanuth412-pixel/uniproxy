import { Suspense } from "react";
import { Hero, NetworkStats } from "../components/home/hero";
import { NetworkSections, ProxyOverview, UnlimitedIpv6Section } from "../components/home/network-sections";
import { PricingPreview } from "../components/home/pricing-preview";
import { ProxyProducts } from "../components/home/proxy-products";
import { getStorefrontCatalog } from "../lib/catalog/catalog-source.server";

async function HomeCatalogSections() {
  const catalog = await getStorefrontCatalog();
  if (!catalog.homepageProducts || catalog.homepageProducts.length === 0) {
    return <section className="section shell config-unavailable" role="status">
      {catalog.source === "catproxies" && !catalog.products
        ? "The live catalog is temporarily unavailable. Temporary packages are not being substituted."
        : "There are no packages available in the selected catalog."}
    </section>;
  }
  return (
    <>
      <p className="catalog-pricing-source">{catalog.source === "catproxies"
        ? `Live supplier catalog${catalog.freshness === "stale" ? " · showing a recent cached snapshot; checkout requires fresh data" : ""}`
        : "Temporary catalog"}</p>
      <ProxyProducts products={catalog.homepageProducts} />
      <PricingPreview products={catalog.homepageProducts} catalogSource={catalog.source} />
    </>
  );
}

async function HomeUnlimitedIpv6() {
  const catalog = await getStorefrontCatalog();
  const variant = catalog.products?.find(({ id }) => id === "ipv6")?.variants.find(({ id }) => id === "speed");
  return <UnlimitedIpv6Section variant={variant} />;
}

function CatalogLoading() {
  return <section className="section shell config-unavailable" role="status" aria-busy="true">Loading catalog…</section>;
}

export default function Home() {
  return (
    <main id="main">
      <Hero />
      <NetworkStats />
      <ProxyOverview />
      <Suspense fallback={<CatalogLoading />}><HomeCatalogSections /></Suspense>
      <NetworkSections unlimitedSection={<Suspense fallback={null}><HomeUnlimitedIpv6 /></Suspense>} />
    </main>
  );
}
