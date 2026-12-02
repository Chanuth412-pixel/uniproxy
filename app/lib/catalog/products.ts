import type { IconName } from "../../components/ui";
import { availableProductIds } from "./product-availability";

export type Question = readonly [question: string, answer: string];
type Feature = { icon: IconName; title: string; text: string };

type ProductCopy = {
  label: string;
  name: string;
  hero: readonly [start: string, highlight: string, end?: string];
  tone: "blue" | "green" | "coral" | "violet" | "amber" | "teal";
  icon: IconName;
  description: string;
  menuDescription: string;
  highlights: readonly string[];
  stats: readonly (readonly [value: string, label: string])[];
  featureHeading: string;
  features: readonly Feature[];
  uses: readonly string[];
  billing: string;
  targeting: string;
  protocols: string;
  questions: readonly Question[];
};

export const products = {
  residential: {
    label: "Residential",
    name: "Residential Proxies",
    hero: ["Residential Proxies With", "20M+ Real IPs", "Across 195 Countries"],
    tone: "blue",
    icon: "home",
    description: "Connect through real home IPs for location-aware data collection. Use one backconnect gateway, rotate per request or keep an IP for a series of related requests.",
    menuDescription: "Real home IPs with country, region and city targeting.",
    highlights: ["20M+ residential IPs", "Country, region, city and ISP targeting", "Rotating and sticky sessions", "HTTP and SOCKS5"],
    stats: [["20M+", "Residential IPs"], ["195", "Countries"], ["99.9%", "Supplier uptime target"], ["~0.6s", "Supplier average response"]],
    featureHeading: "Built for high-volume residential proxy operations",
    features: [
      { icon: "home", title: "Real residential addresses", text: "Reach the web through addresses assigned to residential devices and refreshed through the backconnect pool." },
      { icon: "pin", title: "Granular location targeting", text: "Choose the country, region, city or provider appropriate to your localized workflow." },
      { icon: "code", title: "HTTP and SOCKS5", text: "Connect from proxy-aware libraries, browsers and command-line clients." },
      { icon: "activity", title: "Rotating and sticky sessions", text: "Change addresses between requests or hold a single address for a multi-step task." },
      { icon: "layers", title: "Concurrent connections", text: "Run parallel requests through one gateway without a per-plan concurrency limit." },
      { icon: "server", title: "Gateway selection", text: "Choose a gateway endpoint that suits where your tools run." },
    ],
    uses: ["Public web data collection", "Local search monitoring", "Regional ad verification", "Market research"],
    billing: "Per GB",
    targeting: "Country, region, city and ISP",
    protocols: "HTTP and SOCKS5",
    questions: [
      ["What is a residential proxy?", "It routes a connection through an IP address issued to a residential device by an internet provider. It can help you read public content as it appears in another location."],
      ["How do rotating and sticky sessions work?", "Rotation can assign a fresh IP per request. A sticky session keeps one address for a defined period, which helps when consecutive requests need the same source."],
      ["What is the difference between Standard and Premium?", "Both are residential traffic packages. Premium uses a separate pool with its own package sizes and rates. You can compare both pools in the selector."],
      ["Do you charge by traffic or by IP?", "These plans are billed by the selected number of gigabytes. For a fixed term with unmetered traffic, see Unlimited Residential."],
    ],
  },
  "unlimited-residential": {
    label: "Unlimited Residential",
    name: "Unlimited Residential Proxies",
    hero: ["Unlimited Residential Proxies for", "Continuous Workloads"],
    tone: "green",
    icon: "globe",
    description: "Use a fixed-term rotating residential plan for sustained data collection and monitoring. The network provides unmetered traffic through a pool of more than one million residential peers.",
    menuDescription: "Unmetered residential traffic for sustained work.",
    highlights: ["1M+ residential peers", "Unmetered traffic", "Country targeting", "HTTP, SOCKS5 and UDP"],
    stats: [["1M+", "Residential peers"], ["195", "Countries"], ["Unmetered", "Traffic"], ["HTTP / SOCKS5 / UDP", "Protocols"]],
    featureHeading: "Residential access without per-GB billing",
    features: [
      { icon: "globe", title: "Country targeting", text: "Route requests through the residential peer pool across supported countries." },
      { icon: "activity", title: "Session control", text: "Use rotating or static sessions according to the workflow." },
      { icon: "layers", title: "Unlimited concurrent connections", text: "Run parallel jobs without a per-connection cap published for the plan." },
      { icon: "code", title: "Three supported protocols", text: "Use HTTP, SOCKS5 or UDP through compatible clients and tooling." },
      { icon: "chart", title: "Fixed-term billing", text: "Select a day, a week or a 30-day term with a fixed total for the selected period." },
      { icon: "network", title: "Residential peer pool", text: "Requests route through a peer network with more than a million addresses." },
    ],
    uses: ["Continuous availability checks", "Large public data collection jobs", "Long-running regional monitoring"],
    billing: "Fixed term",
    targeting: "Country",
    protocols: "HTTP, SOCKS5 and UDP",
    questions: [
      ["What does unlimited cover?", "These plans are sold by duration with unmetered bandwidth. The total you see covers the chosen term."],
      ["How long can I choose?", "The published terms are one day, seven days and 30 days."],
      ["Which protocols and sessions are available?", "The published plan supports HTTP, SOCKS5 and UDP, with rotating or static sessions and country targeting."],
    ],
  },
  datacenter: {
    label: "Datacenter",
    name: "Datacenter Proxies",
    hero: ["Datacenter Proxies With", "15,000+ IPs", "and Flexible Bandwidth"],
    tone: "green",
    icon: "server",
    description: "Choose server-hosted proxies for throughput-sensitive work. Configure the term, shared IP pool size and traffic allowance, with a choice of static or rotating sessions.",
    menuDescription: "Fast, server-hosted IPs for high-volume workflows.",
    highlights: ["Static or rotating IPs", "Metered and unlimited bandwidth options", "HTTP, SOCKS5 and UDP", "Country availability checked at checkout"],
    stats: [["15,000+", "Datacenter IPs"], ["Live", "Country pools"], ["10 Gbps", "Supplier network speed"], ["HTTP / SOCKS5", "Proxy protocols"]],
    featureHeading: "What a datacenter proxy delivers",
    features: [
      { icon: "bolt", title: "Server-hosted infrastructure", text: "Use addresses hosted in datacenters for workloads that prioritize throughput and latency." },
      { icon: "layers", title: "Configurable plans", text: "Combine a supported IP pool size, bandwidth tier and duration." },
      { icon: "activity", title: "Unmetered option", text: "An unlimited traffic tier is available for supported IP pool sizes." },
      { icon: "code", title: "Protocol and session options", text: "Use HTTP, SOCKS5 or UDP with static or rotating sessions." },
      { icon: "network", title: "Concurrency add-on", text: "Eligible plans can increase concurrent connections per IP." },
      { icon: "pin", title: "Country availability", text: "Split the selected IP count across country pools with stock reported by the supplier." },
    ],
    uses: ["High-volume public web scraping", "Price and market monitoring", "Search rank tracking", "Data ingestion"],
    billing: "IPs, bandwidth and term",
    targeting: "Country and IP allocation",
    protocols: "HTTP, SOCKS5 and UDP",
    questions: [
      ["How is a datacenter plan priced?", "The total depends on the duration, IP count, bandwidth tier and supported add-ons you select."],
      ["When is unlimited bandwidth available?", "The reference offers its unlimited tier from 1,000 IPs. Choose the tier to see eligible pool sizes."],
      ["Can I keep an IP or rotate through the pool?", "The network offers static or rotating usage. Select the session behavior when configuring your connection."],
      ["Where are the available datacenter pools?", "The checkout preview lists countries and stock from the latest validated supplier availability response. A stock check does not reserve IPs."],
    ],
  },
  mobile: {
    label: "Mobile",
    name: "Mobile Proxies",
    hero: ["Mobile Proxies With", "5M+ Cellular IPs", "Across 150+ Countries"],
    tone: "coral",
    icon: "mobile",
    description: "Access IPs assigned to real cellular devices on 4G and 5G networks. Choose a region or carrier for mobile app testing, local verification and public data collection.",
    menuDescription: "Real 4G and 5G carrier IPs for mobile testing.",
    highlights: ["4G and 5G carrier IPs", "Country, region and carrier targeting", "Rotating and sticky sessions", "HTTP and SOCKS5"],
    stats: [["5M+", "Mobile IPs"], ["150+", "Countries"], ["4G / 5G", "Carrier networks"], ["HTTP / SOCKS5", "Protocols"]],
    featureHeading: "What a mobile proxy delivers",
    features: [
      { icon: "mobile", title: "Carrier-assigned IPs", text: "Use addresses sourced from real devices on LTE, 4G and 5G networks." },
      { icon: "globe", title: "Coverage across 150+ countries", text: "Compare how apps, ads and public pages appear from different cellular markets." },
      { icon: "wifi", title: "Carrier-grade routing", text: "Requests originate from the kinds of shared cellular networks used by mobile subscribers." },
      { icon: "activity", title: "Rotating and sticky sessions", text: "Change the IP between requests or keep it for a related sequence." },
      { icon: "pin", title: "Carrier targeting", text: "Select a country, region or internet provider when configuring a session." },
      { icon: "code", title: "HTTP and SOCKS5", text: "Use standard proxy protocols and username and password authentication." },
    ],
    uses: ["Mobile app testing", "Ad verification on cellular networks", "Mobile search monitoring", "Localized market research"],
    billing: "Per GB",
    targeting: "Country, region and carrier",
    protocols: "HTTP and SOCKS5",
    questions: [
      ["How are mobile proxies different from residential proxies?", "Mobile addresses are issued by cellular carriers. Standard residential addresses come from consumer internet connections such as home broadband."],
      ["Can I choose a mobile carrier?", "Country, region and ISP targeting are supported when the connection is configured."],
      ["What determines the total?", "Mobile plans are traffic packages. The per-GB rate depends on the number of gigabytes you select."],
    ],
  },
  isp: {
    label: "Static ISP",
    name: "Static ISP Proxies",
    hero: ["Static Residential ISP Proxies", "by City and Carrier"],
    tone: "amber",
    icon: "wifi",
    description: "Keep the same ISP-registered address throughout your plan. Choose from dedicated static IPs with unlimited bandwidth and location and carrier selection.",
    menuDescription: "Steady ISP-assigned IPs for longer sessions.",
    highlights: ["Dedicated static addresses", "Country, city and carrier selection", "Unlimited bandwidth", "HTTP and SOCKS5 on one port"],
    stats: [["680,000+", "Dedicated IPs"], ["62", "Countries"], ["10 + Auto", "Server choices"], ["Unmetered", "Bandwidth"]],
    featureHeading: "What static ISP proxies include",
    features: [
      { icon: "shield", title: "A dedicated static address", text: "The same ISP-registered IP stays assigned to your plan for its duration." },
      { icon: "pin", title: "City and carrier selection", text: "Choose a country and a city. Carrier-specific selection is an optional add-on." },
      { icon: "activity", title: "Unlimited traffic", text: "Pricing is based on the number of static addresses and the selected plan length." },
      { icon: "code", title: "Shared protocol port", text: "HTTP and SOCKS5 run on the same port. An optional filter narrows the pool to UDP-capable IPs." },
      { icon: "checkCircle", title: "Standard and Clean Score", text: "Clean Score addresses are checked for fraud score before delivery. Standard has the larger pool." },
      { icon: "layers", title: "IP replacements", text: "Add up to five replacement credits with the plan." },
    ],
    uses: ["Long-running sessions", "Repeated regional checks", "Workflows that need a stable address"],
    billing: "Per IP and term",
    targeting: "Country, city and carrier",
    protocols: "HTTP and SOCKS5, optional UDP",
    questions: [
      ["What is a static ISP proxy?", "It is an IP registered to a residential internet provider and hosted on server infrastructure. The address remains fixed during the plan."],
      ["How do Standard and Clean Score differ?", "Standard has broader stock. Clean Score is sold as a checked pool, with a fraud score check before the address is assigned."],
      ["Can I select a city and carrier?", "Yes. The preview lists a subset of publicly shown locations. Carrier-specific selection is optional and is priced per IP."],
      ["What do the replacement credits cover?", "Each credit allows a later swap of one IP. Up to five can be added to the plan."],
    ],
  },
  ipv6: {
    label: "IPv6",
    name: "IPv6 Proxies",
    hero: ["Rotating", "IPv6 Proxies"],
    tone: "violet",
    icon: "network",
    description: "Reach IPv6-enabled targets through 14 /32 subnets in four countries. Choose from the packages currently listed in the catalog; additional billing options appear only when available.",
    menuDescription: "Large address pools for IPv6-compatible workloads.",
    highlights: ["Native IPv6 addresses", "Catalog-listed traffic options", "Rotating or static sessions", "HTTP and SOCKS5"],
    stats: [["14 /32", "Subnets"], ["4", "Countries"], ["1 Gbps", "Maximum listed speed"], ["HTTP / SOCKS5", "Protocols"]],
    featureHeading: "IPv6 capacity for compatible targets",
    features: [
      { icon: "network", title: "Large address space", text: "Choose IPv6 when you need address diversity and your target supports native IPv6." },
      { icon: "activity", title: "Direct routing", text: "IPv6 routes traffic without relying on the same address sharing used by many IPv4 networks." },
      { icon: "code", title: "HTTP and SOCKS5", text: "Both proxy protocols work with compatible clients and tools." },
      { icon: "bolt", title: "Catalog-listed options", text: "Only the packages available in the selected catalog appear in the configurator." },
      { icon: "database", title: "Metered traffic packs", text: "Pay for a fixed amount of traffic if your workload does not call for an unlimited term." },
      { icon: "pin", title: "Country targeting", text: "The network offers IPv6 gateways in the United States, United Kingdom, Germany and Netherlands." },
    ],
    uses: ["High-volume IPv6 data collection", "Regional search monitoring", "IPv6-native services and pipelines"],
    billing: "By listed package and term",
    targeting: "Country",
    protocols: "HTTP and SOCKS5",
    questions: [
      ["Does my target need to support IPv6?", "Yes. Confirm the destination has IPv6 connectivity before selecting one of these plans."],
      ["Which IPv6 billing options are available?", "The configurator shows the packages currently available in the selected catalog. It does not add options that the supplier has not returned."],
      ["Do IPv6 plans rotate?", "The reference supports rotating and static sessions. You choose the session behavior when configuring the connection."],
    ],
  },
  dedicated: {
    label: "Dedicated ISP",
    name: "Dedicated ISP Proxies",
    hero: ["Dedicated ISP Proxies", "for Site-Specific Work"],
    tone: "teal",
    icon: "shield",
    description: "Private static ISP IPs sold in monthly packs and tuned for a selected category of sites.",
    menuDescription: "Private static IPs assigned exclusively to your plan.",
    highlights: ["Exclusive static IPs", "30-day plan", "Unlimited bandwidth", "HTTP, SOCKS5 and UDP"],
    stats: [],
    featureHeading: "Dedicated ISP options",
    features: [],
    uses: ["Site-specific access"],
    billing: "Fixed IP packs for 30 days",
    targeting: "Country and site category",
    protocols: "HTTP, SOCKS5 and UDP",
    questions: [],
  },
} as const satisfies Record<string, ProductCopy>;

export type ProductId = keyof typeof products;
export type ProductPageId = Exclude<ProductId, "dedicated">;

export const productPageIds = availableProductIds.filter((id): id is ProductPageId => id !== "dedicated");

export function productHref(id: ProductId) {
  return id === "dedicated" ? "/pricing#dedicated" : `/proxies/${id}`;
}
