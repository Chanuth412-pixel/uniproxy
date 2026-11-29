export const contactEmail = "hello@uniproxy.cc";
export const contactHref = `mailto:${contactEmail}`;
export const trialHref = `${contactHref}?subject=UniProxy%20trial%20request`;

export const useCases = [
  { title: "Ecommerce", icon: "cart", description: "Collect public product listings and compare prices across regional storefronts." },
  { title: "Social media", icon: "mobile", description: "Check how your own content and app experiences appear in different markets." },
  { title: "Market research", icon: "chart", description: "Gather public data from multiple locations to study market and consumer trends." },
  { title: "Ad verification", icon: "shield", description: "Confirm where your ads appear and review regional placements and landing pages." },
  { title: "SEO monitoring", icon: "search", description: "Measure local search rankings and compare the results users see across regions." },
  { title: "Regional QA", icon: "pin", description: "Check localization, translations and regional availability on websites you operate." },
] as const;
