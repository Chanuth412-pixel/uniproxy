import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Configurator } from "../../../components/catalog/configurator";
import { ProductFeatures, ProductHero, ProductLocations, ProductUses, RelatedProducts } from "../../../components/catalog/product-details";
import { FaqSection } from "../../../components/faq-section";
import { ButtonLink, SectionHeading } from "../../../components/ui";
import { getStorefrontCatalog, getStorefrontDatacenterLocations } from "../../../lib/catalog/catalog-source.server";
import { isProductAvailable } from "../../../lib/catalog/product-availability";
import { productHref, productPageIds, products } from "../../../lib/catalog/products";

type ProductPageProps = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return productPageIds.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const id = productPageIds.find((product) => product === slug);
  if (!id) return {};
  return { title: `${products[id].name} | UniProxy`, description: products[id].description };
}

async function ProductPricing({ id }: { id: (typeof productPageIds)[number] }) {
  const catalog = await getStorefrontCatalog();
  const product = catalog.products?.find(({ id: productId }) => productId === id);
  if (!product) {
    return <div className="surface config-unavailable" role="status">
      {catalog.source === "catproxies" && !catalog.products
        ? "The live catalog is temporarily unavailable. Temporary packages are not being substituted."
        : "There are no packages available for this product in the selected catalog."}
    </div>;
  }
  return (
    <>
      <Configurator product={product} catalogSource={catalog.source} />
      <p className="catalog-pricing-source">{catalog.source === "catproxies"
        ? `Live supplier catalog · provisional price preview${catalog.freshness === "stale" ? " · showing a recent cached snapshot; checkout requires fresh data" : ""}`
        : "Temporary catalog · Checkout preview only"}</p>
    </>
  );
}

async function DatacenterLocationList() {
  const stock = await getStorefrontDatacenterLocations();
  return <ProductLocations id="datacenter" locations={stock.locations} availabilityAvailable={stock.available} />;
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const id = productPageIds.find((product) => product === slug);
  if (!id) notFound();

  const product = products[id];
  return (
    <main id="main" className="catalog-page product-detail-page" data-tone={product.tone}>
      <ProductHero id={id} product={product} />
      {id === "isp" && <ProductLocations id={id} />}
      {id === "datacenter" && <Suspense fallback={<div className="section shell config-unavailable" role="status" aria-busy="true">Loading country availability…</div>}>
        <DatacenterLocationList />
      </Suspense>}
      <ProductFeatures product={product} />
      {id === "residential" && <ProductUses product={product} />}
      <section id="pricing" className="section pricing-section catalog-product-pricing">
        <div className="shell pricing-shell">
          <SectionHeading label="Pricing" title={`${product.label} proxy pricing`}>
            Select a package to see the estimated total in USD.
          </SectionHeading>
          <Suspense fallback={<div className="surface config-unavailable" role="status" aria-busy="true">Loading pricing packages…</div>}>
            <ProductPricing id={id} />
          </Suspense>
          {id === "isp" && isProductAvailable("dedicated") && <div className="catalog-inline-link"><ButtonLink href={productHref("dedicated")} variant="secondary">Explore dedicated ISP packs</ButtonLink></div>}
        </div>
      </section>
      {id !== "residential" && <ProductUses product={product} />}
      <RelatedProducts id={id} />
      <FaqSection questions={product.questions} />
    </main>
  );
}
