import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Configurator } from "../../../components/catalog/configurator";
import { ProductFeatures, ProductHero, ProductLocations, ProductUses, RelatedProducts } from "../../../components/catalog/product-details";
import { FaqSection } from "../../../components/faq-section";
import { ButtonLink, SectionHeading } from "../../../components/ui";
import { getAvailableProduct } from "../../../lib/catalog/catalog.server";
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

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const id = productPageIds.find((product) => product === slug);
  if (!id) notFound();

  const catalogProduct = getAvailableProduct(id);
  if (!catalogProduct) notFound();
  const product = products[id];
  return (
    <main id="main" className="catalog-page product-detail-page" data-tone={product.tone}>
      <ProductHero id={id} product={product} />
      {(id === "isp" || id === "datacenter") && <ProductLocations id={id} />}
      <ProductFeatures product={product} />
      {id === "residential" && <ProductUses product={product} />}
      <section id="pricing" className="section pricing-section catalog-product-pricing">
        <div className="shell pricing-shell">
          <SectionHeading label="Pricing" title={`${product.label} proxy pricing`}>
            Select a package to see the estimated total in USD.
          </SectionHeading>
          <Configurator product={catalogProduct} />
          <p className="catalog-pricing-source">Temporary catalog · Checkout preview only</p>
          {id === "isp" && isProductAvailable("dedicated") && <div className="catalog-inline-link"><ButtonLink href={productHref("dedicated")} variant="secondary">Explore dedicated ISP packs</ButtonLink></div>}
        </div>
      </section>
      {id !== "residential" && <ProductUses product={product} />}
      <RelatedProducts id={id} />
      <FaqSection questions={product.questions} />
    </main>
  );
}
