import Image from "next/image";
import caseArt from "../../../public/uni-use-cases.webp";
import type { ReactNode } from "react";
import { FaqSection } from "../faq-section";
import { StackCompatibility } from "./stack-compatibility";
import { ButtonLink, IconTile, SectionHeading } from "../ui";
import { formatRate } from "../../lib/catalog/pricing";
import { productHref, products } from "../../lib/catalog/products";
import type { Variant } from "../../lib/catalog/types";
import { contactHref, trialHref, useCases } from "./content";

const features = [
  { icon: "network", title: "Datacenter and IPv6 pools", description: "Choose server-hosted addresses or native IPv6 access for supported destinations." },
  { icon: "pin", title: "Country targeting", description: "Choose from supported countries. Datacenter checkout lets you preview the IP allocation for each country." },
  { icon: "activity", title: "Static and rotating sessions", description: "Rotate through the IP pool or keep the same address for a multi-step workflow." },
  { icon: "bolt", title: "Flexible bandwidth", description: "Choose from the Datacenter and IPv6 packages currently listed in pricing." },
  { icon: "code", title: "HTTP and SOCKS5", description: "Use standard proxy connections with command-line clients, browser testing tools and application code." },
  { icon: "shield", title: "Credential-based access", description: "Authenticate with a username and password. Supported plans can also use IP allowlisting." },
] as const;

const steps = [
  { title: "Request access", description: "Tell us what you’re building and where you need coverage.", icon: "mail" },
  { title: "Pick a plan", description: "Choose a proxy type and the traffic, duration or IP count your project needs.", icon: "layers" },
  { title: "Configure your connection", description: "Add your proxy endpoint and credentials to an HTTP or SOCKS5 client.", icon: "code" },
] as const;

const questions = [
  ["Which proxy types does UniProxy offer?", "UniProxy offers Datacenter proxies and IPv6 proxies. Browse the pricing page to compare eligible packages for both."],
  ["What is the difference between rotating and static sessions?", "Rotating sessions use different addresses from the selected pool. Static sessions keep the same address for related requests."],
  ["When should I choose Datacenter or IPv6?", "Choose Datacenter for server-hosted IPs and configurable bandwidth. Choose IPv6 for targets that support IPv6 and workloads that benefit from a larger address space."],
  ["Can I choose a location?", "Both products offer country targeting. The Datacenter checkout preview lets you allocate the selected IP count across supported countries."],
  ["Which proxy protocols are supported?", "Both products support HTTP and SOCKS5. Datacenter packages also support UDP."],
  ["How do I request a trial or confirm a price?", "Use the contact link for trial availability. The pricing page can show an estimate for a specific package."],
] as const;

export function UnlimitedIpv6Section({ variant }: { variant?: Variant }) {
  const offers = variant?.offers.filter(({ choices }) => choices.speed === "30") ?? [];
  if (!offers.length) return null;
  return (
    <section id="unlimited" className="section section--compact unlimited-section">
      <div className="shell">
        <div className="unlimited-card surface">
          <div>
            <span className="eyebrow">Unlimited plan</span>
            <h2>Unlimited IPv6 proxies</h2>
            <p>Run continuous workloads on IPv6-compatible destinations without tracking usage by the gigabyte. Choose a fixed speed and a daily, weekly or monthly term.</p>
            <ButtonLink href={`${productHref("ipv6")}#pricing`} arrow>Explore unlimited access</ButtonLink>
          </div>
          <div className="unlimited-rates">
            <p>Estimated rates at 30 Mbps</p>
            <dl>{offers.map(({ id, totalCents, basis }) => basis && (
              <div key={id}><dt>{basis.amount} {basis.amount === 1 ? "day" : "days"}</dt><dd>{formatRate(totalCents, basis.amount, "day")}/day</dd></div>
            ))}</dl>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ProxyOverview() {
  return (
    <section className="section section--compact proxy-overview">
      <div className="shell">
        <SectionHeading label="Proxy types" title="What are Datacenter and IPv6 proxies?" />
        <div className="overview-grid">
          <article className="surface"><IconTile icon="server" /><h3>Datacenter proxies</h3><p>Server-hosted IPs for high-throughput workloads. Choose the pool size, bandwidth allowance and term for your project.</p></article>
          <article className="surface"><IconTile icon="network" /><h3>IPv6 proxies</h3><p>Native IPv6 addresses for compatible destinations. Configure from the packages currently listed in pricing.</p></article>
        </div>
      </div>
    </section>
  );
}

export function NetworkSections({ unlimitedSection }: { unlimitedSection?: ReactNode }) {
  return (
    <>
      <section id="features" className="section features">
        <div className="shell">
          <SectionHeading label="Network features" title="Built for reliable proxy operations">
            Control where requests come from, when addresses rotate and how your tools connect.
          </SectionHeading>
          <div className="feature-grid">
            {features.map((feature) => <article className="surface feature-card" key={feature.title}><IconTile icon={feature.icon} /><h3>{feature.title}</h3><p>{feature.description}</p></article>)}
          </div>
        </div>
      </section>
      <section id="use-cases" className="section use-cases">
        <div className="shell">
          <SectionHeading label="Use cases" title="One network for work across markets">
            Use location-specific connections to check what people see in different parts of the world.
          </SectionHeading>
          <div className="use-case-layout">
            <Image src={caseArt} alt="" className="use-case-art" sizes="(max-width: 760px) min(90vw, 420px), 38vw" />
            <div className="use-case-grid">
              {useCases.map((item, index) => <article id={`use-case-${index + 1}`} className="surface use-case-card" key={item.title}><IconTile icon={item.icon} /><div><h3>{item.title}</h3><p>{item.description}</p></div></article>)}
            </div>
          </div>
        </div>
      </section>
      <section id="quick-start" className="section section--compact quick-start">
        <div className="shell">
          <SectionHeading label="Quick start" title="From choosing a plan to your first request" />
          <ol className="step-grid">
            {steps.map((step) => <li key={step.title}><IconTile icon={step.icon} /><h3>{step.title}</h3><p>{step.description}</p></li>)}
          </ol>
        </div>
      </section>
      {unlimitedSection}
      <section id="comparison" className="section section--compact comparison-section">
        <div className="shell">
          <SectionHeading label="Proxy comparison" title="Datacenter vs. IPv6 proxies" />
          <table className="comparison-table surface">
            <thead><tr><th scope="col">Category</th><th scope="col">Datacenter</th><th scope="col">IPv6</th></tr></thead>
            <tbody>
              <tr><th scope="row">Addresses</th><td>Server-hosted IPs</td><td>Native IPv6 addresses</td></tr>
              <tr><th scope="row">Best for</th><td>High-throughput jobs</td><td>IPv6-compatible destinations</td></tr>
              <tr><th scope="row">Targeting</th><td>{products.datacenter.targeting}</td><td>{products.ipv6.targeting}</td></tr>
              <tr><th scope="row">Protocols</th><td>{products.datacenter.protocols}</td><td>{products.ipv6.protocols}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
      <StackCompatibility />
      <section className="section section--compact contact-cta">
        <div className="shell">
          <div className="contact-inner">
            <h2>Try the UniProxy network</h2>
            <p>Tell us what you’d like to test and where you need coverage.</p>
            <div className="flex flex-wrap justify-center gap-3"><ButtonLink href={trialHref} arrow>Request a Free Trial</ButtonLink><ButtonLink href={contactHref} variant="secondary">Talk to Sales</ButtonLink></div>
          </div>
        </div>
      </section>
      <FaqSection questions={questions} />
    </>
  );
}
