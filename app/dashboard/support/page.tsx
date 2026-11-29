import type { Metadata } from "next";
import { DashboardContent, DashboardHeading } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { contactEmail, contactHref } from "../../components/home/content";
import { ButtonLink, Icon, IconTile } from "../../components/ui";

export const metadata: Metadata = { title: dashboardLinks.support.label };

const questions = [
  ["How do I choose between Datacenter and IPv6?", "Choose Datacenter when you need an IP pool with a set size and want to allocate it across countries. Choose IPv6 for destinations that support IPv6, with a traffic package or fixed-speed unlimited plan."],
  ["Can I place an order from the checkout preview?", "The preview shows the package details, options and estimated cost. Ordering and payment are currently unavailable."],
  ["Where will I find proxy connection details?", "Open Active Plans to find connection details for provisioned plans. Use Orders and Invoices to find order and payment records."],
] as const;

function SupportContent() {
  return (
    <>
      <div className="dash-panel-grid">
        <section className="surface dash-info-panel" aria-labelledby="dash-support-email">
          <div className="dash-info-heading"><IconTile icon="mail" /><h2 id="dash-support-email">Email support</h2></div>
          <p>Send your question to {contactEmail}. For connection issues, include the proxy type and any error message.</p>
          <ButtonLink href={contactHref}>Email UniProxy</ButtonLink>
        </section>
        <section className="surface dash-info-panel" aria-labelledby="dash-support-guide">
          <div className="dash-info-heading"><IconTile icon="book" /><h2 id="dash-support-guide">Setup guide</h2></div>
          <p>See how to configure and verify a proxy connection.</p>
          <ButtonLink href="/#quick-start" variant="secondary">Read the quick start</ButtonLink>
        </section>
      </div>
      <section className="surface dash-info-panel dash-faq" aria-labelledby="dash-faq-heading">
        <h2 id="dash-faq-heading">Common questions</h2>
        {questions.map(([question, answer]) => (
          <details key={question}>
            <summary>{question}<Icon name="chevron" /></summary>
            <p>{answer}</p>
          </details>
        ))}
      </section>
    </>
  );
}

export default function SupportPage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.support.label} description="Get help with plans, proxy setup and your UniProxy account." />
      <DashboardContent render={SupportContent} />
    </>
  );
}
