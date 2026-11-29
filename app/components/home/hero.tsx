import Image from "next/image";
import networkArt from "../../../public/uni-network.webp";
import { products } from "../../lib/catalog/products";
import { ButtonLink, CheckList, Icon, IconTile } from "../ui";
import { trialHref } from "./content";

const stats = [
  { value: products.datacenter.stats[0][0], label: "Datacenter IPs" },
  { value: products.datacenter.stats[2][0], label: "Datacenter network speed" },
  { value: products.ipv6.stats[0][0], label: "IPv6 subnets" },
  { value: products.ipv6.stats[1][0], label: "IPv6 countries" },
];

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-heading">
      <div className="hero-sparks" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
      <div className="shell hero-grid">
        <div className="hero-copy">
          <div className="hero-badge"><Icon name="globe" /> UniProxy network <span /> Country targeting</div>
          <h1 id="hero-heading">Datacenter and <em>IPv6 Proxies</em></h1>
          <p className="hero-description">Choose server-hosted IPs for high-throughput work or IPv6 addresses for compatible targets. Compare packages by bandwidth, traffic or term.</p>
          <CheckList items={["Static and rotating sessions", "Metered and unlimited bandwidth options", "HTTP and SOCKS5 support"]} />
          <div className="hero-actions">
            <ButtonLink href={trialHref} arrow>Request a Free Trial</ButtonLink>
            <ButtonLink href="/pricing" variant="secondary">View Pricing</ButtonLink>
          </div>
          <p className="hero-note"><Icon name="checkCircle" /> No credit card required to request a trial</p>
        </div>
        <div className="hero-visual">
          <div className="hero-route" aria-hidden="true"><i /><i /><i /></div>
          <Image className="hero-art" src={networkArt} alt="The UniProxy fox beside a neighborhood connected by green network nodes" sizes="(max-width: 760px) 90vw, (max-width: 1250px) 48vw, 610px" preload />
          <div className="hero-metric hero-metric--pool"><IconTile icon="globe" /><div><span>Datacenter IP pool</span><strong>{products.datacenter.stats[0][0]} IPs</strong></div></div>
          <div className="hero-metric hero-metric--speed" data-tone="blue"><IconTile icon="bolt" /><div><span>Datacenter network</span><strong>{products.datacenter.stats[2][0]}</strong></div></div>
        </div>
      </div>
    </section>
  );
}

export function NetworkStats() {
  return (
    <section className="stats-section" aria-label="Supplier network at a glance">
      <dl className="shell stats-grid">
        {stats.map(({ value, label }) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}
