import { Hero, NetworkStats } from "../components/home/hero";
import { NetworkSections, ProxyOverview } from "../components/home/network-sections";
import { PricingPreview } from "../components/home/pricing-preview";
import { ProxyProducts } from "../components/home/proxy-products";
import { getHomepageProducts } from "../lib/catalog/catalog.server";

export default function Home() {
  const products = getHomepageProducts();

  return (
    <main id="main">
      <Hero />
      <NetworkStats />
      <ProxyOverview />
      <ProxyProducts products={products} />
      <PricingPreview products={products} />
      <NetworkSections />
    </main>
  );
}
