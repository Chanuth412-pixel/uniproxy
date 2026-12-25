import { Suspense } from "react";
import { Hero, NetworkStats } from "../components/home/hero";
import { NetworkSections, UnlimitedIpv6Section } from "../components/home/network-sections";
import { PricingPreview } from "../components/home/pricing-preview";
import { ProxyProducts } from "../components/home/proxy-products";
import { getStorefrontCatalog } from "../lib/catalog/catalog-source.server";
import { showCatalogDiagnostics } from "../components/catalog/diagnostics";

async function HomeCatalogSections() {
  const catalog = await getStorefrontCatalog();
  if (!catalog.homepageProducts || catalog.homepageProducts.length === 0) {
    return <section className="section shell config-unavailable" role="status">
      {catalog.source === "catproxies" && !catalog.products
        ? "Pricing is temporarily unavailable. Please check back shortly."
        : "No packages are available right now."}
    </section>;
  }
  return (
    <>
      {catalog.source === "catproxies" && catalog.freshness === "stale" && (
        <p className="catalog-pricing-source" role="status">These prices may be out of date. Please check back for current prices before continuing.</p>
      )}
      {showCatalogDiagnostics && catalog.source !== "catproxies" && <p className="catalog-pricing-source">[dev] Temporary catalog</p>}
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
      <Suspense fallback={<CatalogLoading />}><HomeCatalogSections /></Suspense>
      <NetworkSections unlimitedSection={<Suspense fallback={null}><HomeUnlimitedIpv6 /></Suspense>} />
    </main>
  );
}
