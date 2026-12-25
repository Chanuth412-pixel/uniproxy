import Image from "next/image";
import networkArt from "../../../public/uni-network.webp";
import { products } from "../../lib/catalog/products";
import { ButtonLink, CheckList, Icon } from "../ui";
import { trialHref } from "./content";

const stats = [
  { value: products.datacenter.stats[0][0], label: "Datacenter IPs" },
  { value: products.datacenter.stats[2][0], label: "Datacenter network speed" },
  { value: products.ipv6.stats[0][0], label: "IPv6 subnets" },
  { value: "HTTP · SOCKS5", label: "Plus UDP on datacenter" },
];

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-heading">
      <div className="shell hero-grid">
        <div className="hero-copy">
          <h1 id="hero-heading">Datacenter and <em>IPv6 proxies</em></h1>
          <p className="hero-description">Shared datacenter IPs on a {products.datacenter.stats[2][0]} network, or native IPv6 for targets that support it. Pay by IP count, traffic or term, and connect with a username and password.</p>
          <CheckList items={["Static and rotating sessions", "Metered and unlimited bandwidth options", "HTTP and SOCKS5 support"]} />
          <div className="hero-actions">
            <ButtonLink href={trialHref} arrow>Request a free trial</ButtonLink>
            <ButtonLink href="/pricing" variant="secondary">View pricing</ButtonLink>
          </div>
          <p className="hero-note"><Icon name="checkCircle" /> No credit card required to request a trial</p>
        </div>
        <div className="hero-visual">
          <Image className="hero-art" src={networkArt} alt="The UniProxy fox beside a neighborhood connected by green network nodes" sizes="(max-width: 760px) 90vw, (max-width: 1250px) 48vw, 610px" preload />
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
