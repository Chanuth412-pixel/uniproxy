import { ButtonLink, CheckList, IconTile, SectionHeading } from "../ui";
import type { HomepageProduct } from "../../lib/catalog/catalog.server";
import { productHref } from "../../lib/catalog/products";

export function ProxyProducts({ products }: { products: readonly HomepageProduct[] }) {
  return (
    <section className="section products" id="proxies">
      <div className="shell">
        <SectionHeading label="Proxy solutions" title="Datacenter and IPv6 proxies">
          Choose a network for public data collection, regional testing or high-volume automation.
        </SectionHeading>
        <div className="product-grid">
          {products.map((product) => (
            <article className="product-card surface" key={product.id} id={product.id} data-tone={product.id === "residential" ? "green" : product.tone}>
              <div className="product-card-top">
                <IconTile icon={product.icon} />
                <span className="price-chip">{product.from}</span>
              </div>
              <h3>{product.name}</h3>
              <p>{product.description}</p>
              <CheckList items={product.features} />
              <ButtonLink href={productHref(product.id)} variant="text" arrow>View packages</ButtonLink>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
