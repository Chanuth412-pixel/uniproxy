import { ButtonLink, SectionHeading } from "../ui";
import type { HomepageProduct } from "../../lib/catalog/catalog.server";
import { productHref, products as productCopy } from "../../lib/catalog/products";

function startingPrice(from: string) {
  return from.replace(/^From\s+/i, "");
}

// Up to three numeric figures from the product's own catalog copy. Text values such as
// "Live" or "HTTP / SOCKS5" are skipped; protocols are already in the feature list.
function keyStats(id: HomepageProduct["id"]) {
  return productCopy[id].stats.filter(([value]) => /^[~\d]/.test(value)).slice(0, 3);
}

export function ProxyProducts({ products }: { products: readonly HomepageProduct[] }) {
  return (
    <section className="section products" id="proxies">
      <div className="shell">
        <SectionHeading label="Proxies" title="Choose a network">
          Datacenter suits most scraping and monitoring jobs. Choose IPv6 when your target supports it and you want a larger address space.
        </SectionHeading>
        <div className="network-grid">
          {products.map((product) => {
            const stats = keyStats(product.id);
            return (
              <article className="network" key={product.id} id={product.id}>
                <h3>{product.name}</h3>
                <p className="network-desc">{product.description}</p>
                {stats.length > 0 && (
                  <dl className="network-stats">
                    {stats.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                  </dl>
                )}
                <ul className="network-points">{product.features.map((item) => <li key={item}>{item}</li>)}</ul>
                <div className="network-foot">
                  {product.from.startsWith("From") ? (
                    <p className="network-price"><span>Starting at</span><strong>{startingPrice(product.from)}</strong></p>
                  ) : (
                    <p className="network-price"><strong>{product.from}</strong></p>
                  )}
                  <ButtonLink href={productHref(product.id)} variant="secondary" arrow>View packages</ButtonLink>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
