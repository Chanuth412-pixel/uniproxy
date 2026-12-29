import { Brand, Icon, PageLink } from "../ui";
import { contactEmail, contactHref, trialHref, useCases } from "./content";
import { availableProductIds } from "../../lib/catalog/product-availability";
import { products, productHref } from "../../lib/catalog/products";

const footerGroups = [
  { title: "Proxies", links: availableProductIds.map((id) => ({ label: products[id].name, href: productHref(id) })) },
  {
    title: "Resources",
    links: [
      { label: "Pricing", href: "/pricing" },
      { label: "Network features", href: "/#features" },
      { label: "Quick start", href: "/#quick-start" },
      { label: "Proxy comparison", href: "/pricing#compare" },
      { label: "FAQ", href: "/#faq" },
    ],
  },
  { title: "Use cases", links: useCases.map(({ title }, index) => ({ label: title, href: `/#use-case-${index + 1}` })) },
  {
    title: "UniProxy",
    links: [
      { label: "Contact us", href: contactHref },
      { label: "Request a trial", href: trialHref },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer id="contact" className="footer">
        <div className="shell">
          <div className="footer-grid">
            <div className="footer-contact">
              <Brand masked />
              <p>Datacenter and IPv6 proxies for location-aware work.</p>
              <a href={contactHref} className="footer-email"><Icon name="mail" />{contactEmail}</a>
            </div>
            {footerGroups.map((group) => (
              <div className="footer-links" key={group.title}>
                <h2>{group.title}</h2>
                <ul>{group.links.map((link) => <li key={link.label}><PageLink href={link.href}>{link.label}</PageLink></li>)}</ul>
              </div>
            ))}
          </div>
          <div className="footer-bottom">
            <small>© UniProxy. All rights reserved.</small>
            <a href="#top">Back to top <Icon name="chevron" /></a>
          </div>
        </div>
    </footer>
  );
}
