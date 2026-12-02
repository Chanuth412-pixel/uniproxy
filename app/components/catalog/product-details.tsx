import Link from "next/link";
import { ispLocations } from "../../lib/catalog/locations";
import { productHref, productPageIds, products, type ProductPageId } from "../../lib/catalog/products";
import type { Location } from "../../lib/catalog/types";
import { ButtonLink, CheckList, Icon, IconTile, SectionHeading, type IconName } from "../ui";

type ProductDetails = (typeof products)[ProductPageId];

const orbitIcons: Record<ProductPageId, readonly IconName[]> = {
  residential: ["home", "pin", "wifi", "code"],
  datacenter: ["server", "database", "bolt", "network"],
  mobile: ["wifi", "pin", "activity", "mobile"],
  isp: ["pin", "home", "shield", "server"],
  ipv6: ["code", "network", "bolt", "globe"],
  "unlimited-residential": ["home", "globe", "network", "activity"],
};

export function ProductHero({ id, product }: { id: ProductPageId; product: ProductDetails }) {
  const [start, accent, end] = product.hero;
  const [value, label] = product.stats[1];

  return (
    <>
      <section className="product-detail-hero">
        <div className="shell product-detail-grid">
          <div className="product-detail-copy">
            <span className="eyebrow">{product.name}</span>
            <h1>{start} <em>{accent}</em>{end && ` ${end}`}</h1>
            <p>{product.description}</p>
            <CheckList items={product.highlights} />
            <div className="hero-actions">
              <ButtonLink href="#pricing">Configure a plan</ButtonLink>
              <ButtonLink href="#product-features" variant="secondary">Explore features</ButtonLink>
            </div>
          </div>
          <div className="product-art" aria-hidden="true">
            <div className="product-art-grid" />
            <div className="product-orbit product-orbit--outer" />
            <div className="product-orbit product-orbit--inner" />
            <div className="product-art-core"><Icon name={product.icon} /></div>
            {orbitIcons[id].map((icon, index) => (
              <div className="orbit-node" data-position={index} key={icon}><IconTile icon={icon} /></div>
            ))}
            <div className="hero-metric product-art-metric">
              <IconTile icon="globe" /><div><span>{label}</span><strong>{value}</strong></div>
            </div>
            <div className="surface product-art-panel">
              <strong>{product.name}</strong>
              <CheckList items={product.highlights.slice(0, 3)} />
            </div>
          </div>
        </div>
      </section>
      <section className="stats-section product-detail-stats" aria-label="Network at a glance">
        <dl className="shell stats-grid">
          {product.stats.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
    </>
  );
}

export function ProductFeatures({ product }: { product: ProductDetails }) {
  return (
    <section id="product-features" className="section product-detail-features">
      <div className="shell">
        <SectionHeading label={`${product.label} features`} title={product.featureHeading} />
        <div className="feature-grid">
          {product.features.map(({ icon, title, text }) => (
            <article className="surface feature-card" key={title}>
              <IconTile icon={icon} /><h3>{title}</h3><p>{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ProductLocations({ id, locations, availabilityAvailable = true }: {
  id: "datacenter" | "isp";
  locations?: readonly Location[];
  availabilityAvailable?: boolean;
}) {
  const isp = id === "isp";
  const displayedLocations = isp ? ispLocations : locations ?? [];
  return (
    <section className="section section--compact catalog-locations">
      <div className="shell">
        <SectionHeading label="Locations" title={isp ? "A preview of ISP locations" : "Datacenter country pools"}>
          {isp ? "Browse the locations shown in the public catalog. Choose a preference in the plan configurator." : "Choose how to split the IP count across these countries in the checkout preview."}
        </SectionHeading>
        <ul className="catalog-location-grid">
          {displayedLocations.length
            ? displayedLocations.map(({ id, label, available, cities }) => (
              <li className="surface" key={id}><Icon name="pin" /><div><strong>{label}</strong>
                {available !== undefined && <p>{available.toLocaleString("en-US")} IPs currently available</p>}
                {cities && <p>{cities.map(({ label }) => label).join(", ")}</p>}</div></li>
            ))
            : <li className="surface" role="status">{availabilityAvailable ? "No countries are currently available." : "Live country availability is temporarily unavailable."}</li>}
        </ul>
      </div>
    </section>
  );
}

export function ProductUses({ product }: { product: ProductDetails }) {
  return (
    <section className="section section--compact catalog-uses">
      <div className="shell pricing-shell">
        <SectionHeading label="Use cases" title={`What ${product.label.toLowerCase()} proxies are used for`} />
        <div className="surface catalog-use-list"><CheckList items={product.uses} /></div>
      </div>
    </section>
  );
}

export function RelatedProducts({ id }: { id: ProductPageId }) {
  const relatedIds = productPageIds.filter((candidate) => candidate !== id).slice(0, 3);
  if (!relatedIds.length) return null;

  return (
    <section className="section section--compact catalog-compare">
      <div className="shell">
        <SectionHeading label="Compare" title="Explore other proxy types" />
        <div className="catalog-compare-grid">
          {relatedIds.map((related) => {
            const product = products[related];
            return (
              <article className="surface compare-card" key={related} data-tone={product.tone}>
                <IconTile icon={product.icon} /><h3>{product.name}</h3><p>{product.menuDescription}</p>
                <Link href={productHref(related)}>View product</Link>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
