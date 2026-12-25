import Image from "next/image";
import caseArt from "../../../public/uni-use-cases.webp";
import type { ReactNode } from "react";
import { FaqSection } from "../faq-section";
import { CodeExample } from "./code-example";
import { StackCompatibility } from "./stack-compatibility";
import { ButtonLink, Icon, SectionHeading } from "../ui";
import { formatRate } from "../../lib/catalog/pricing";
import { productHref, products } from "../../lib/catalog/products";
import type { Variant } from "../../lib/catalog/types";
import { contactHref, trialHref, useCases } from "./content";

const features = [
  { icon: "network", title: "Datacenter and IPv6 pools", description: "Choose server-hosted addresses or native IPv6 access for supported destinations." },
  { icon: "pin", title: "Country targeting", description: "Choose the country for each order. Datacenter orders can split their IPs across several countries." },
  { icon: "activity", title: "Static and rotating sessions", description: "Rotate through the IP pool or keep the same address for a multi-step workflow." },
  { icon: "bolt", title: "Metered or unlimited traffic", description: "Buy a set amount of traffic, or an unlimited tier on eligible datacenter pool sizes and IPv6 speed plans." },
  { icon: "code", title: "HTTP and SOCKS5", description: "Works with curl, browser automation, scraping frameworks and anything else that accepts a proxy URL. Datacenter also supports UDP." },
  { icon: "shield", title: "Credential-based access", description: "Authenticate with a username and password. Supported plans can also use IP allowlisting." },
] as const;

const steps = [
  { title: "Request access", description: "Tell us what you’re building and where you need coverage.", icon: "mail" },
  { title: "Pick a plan", description: "Choose a proxy type and the traffic, duration or IP count your project needs.", icon: "layers" },
  { title: "Connect", description: "Copy the host, port and credentials from your dashboard into any HTTP or SOCKS5 client.", icon: "code" },
] as const;

const questions = [
  ["Which proxy types does UniProxy offer?", "Datacenter and IPv6. Both are on the pricing page with their package sizes and terms."],
  ["What is the difference between rotating and static sessions?", "Rotating sessions use different addresses from the selected pool. Static sessions keep the same address for related requests."],
  ["When should I choose Datacenter or IPv6?", "Choose Datacenter for server-hosted IPs and configurable bandwidth. Choose IPv6 for targets that support IPv6 and workloads that benefit from a larger address space."],
  ["Can I choose a location?", "Yes, both products offer country targeting. On a datacenter order you can split the IP count across the countries in stock."],
  ["Which proxy protocols are supported?", "Both products support HTTP and SOCKS5. Datacenter packages also support UDP."],
  ["How do I request a trial or confirm a price?", "Email us to ask about a trial. The pricing page shows the total for any package before you order."],
] as const;

export function UnlimitedIpv6Section({ variant }: { variant?: Variant }) {
  const offers = variant?.offers.filter(({ choices }) => choices.speed === "30") ?? [];
  const speed = variant?.groups.find(({ id }) => id === "speed")?.options.find(({ id }) => id === "30");
  if (!speed || !offers.length) return null;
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
            <p>Estimated rates at {speed.label}</p>
            <dl>{offers.map(({ id, totalCents, basis }) => basis && (
              <div key={id}><dt>{basis.amount} {basis.amount === 1 ? "day" : "days"}</dt><dd>{formatRate(totalCents, basis.amount, "day")}/day</dd></div>
            ))}</dl>
          </div>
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
          <div className="split-head">
            <div><span className="eyebrow">Features</span><h2>What you get</h2></div>
            <p>Choose where requests come from, when addresses rotate and how your tools connect.</p>
          </div>
          <dl className="feat-list">
            {features.map((feature) => (
              <div key={feature.title}><dt><Icon name={feature.icon} />{feature.title}</dt><dd>{feature.description}</dd></div>
            ))}
          </dl>
        </div>
      </section>
      <section id="use-cases" className="section use-cases">
        <div className="shell uc-layout">
          <div className="uc-panel"><Image src={caseArt} alt="" className="use-case-art" sizes="(max-width: 760px) min(90vw, 420px), 36vw" /></div>
          <div>
            <SectionHeading label="Use cases" title="Common uses" align="start">
              Each request leaves from an IP in the country you choose, so you see what local visitors see.
            </SectionHeading>
            <ol className="uc-list">
              {useCases.map((item, index) => (
                <li id={`use-case-${index + 1}`} key={item.title}>
                  <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><h3>{item.title}</h3><p>{item.description}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>
      <section id="quick-start" className="section section--compact quick-start">
        <div className="shell qs-layout">
          <div>
            <SectionHeading label="Quick start" title="From choosing a plan to your first request" align="start" />
            <ButtonLink href="/pricing" variant="secondary" arrow>See plans</ButtonLink>
            <CodeExample />
          </div>
          <ol className="qs-steps">
            {steps.map((step, index) => (
              <li key={step.title}><span aria-hidden="true">{index + 1}</span><div><h3>{step.title}</h3><p>{step.description}</p></div></li>
            ))}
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
            <h2>Want to test before you buy?</h2>
            <p>Tell us which sites and countries you need, and we’ll reply about trial availability.</p>
            <div className="flex flex-wrap justify-center gap-3"><ButtonLink href={trialHref} arrow>Request a free trial</ButtonLink><ButtonLink href={contactHref} variant="secondary">Email sales</ButtonLink></div>
          </div>
        </div>
      </section>
      <FaqSection questions={questions} />
    </>
  );
}
