import type { Metadata } from "next";
import { DashboardContent, DashboardHeading } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { contactEmail, contactHref } from "../../components/home/content";
import { ButtonLink, Icon } from "../../components/ui";

export const metadata: Metadata = { title: dashboardLinks.support.label };

const questions = [
  ["How do I choose between Datacenter and IPv6?", "Choose Datacenter when you need an IP pool with a set size and want to allocate it across countries. Choose IPv6 for destinations that support IPv6, with a traffic package or fixed-speed unlimited plan."],
  ["Where can I review my orders?", "Open Orders to see your plan and order status. Open Payment History to review payments."],
  ["Where will I find proxy connection details?", "Open My Proxies to check delivery and download available credentials."],
] as const;

function SupportContent() {
  return (
    <>
      <div className="dash-panel-grid">
        <section className="surface dash-info-panel" aria-labelledby="dash-support-email">
          <h2 id="dash-support-email">Email support</h2>
          <p>Send your question to {contactEmail}. Include the proxy type and error message with credentials removed.</p>
          <ButtonLink href={contactHref}>Email UniProxy</ButtonLink>
        </section>
        <section className="surface dash-info-panel" aria-labelledby="dash-support-guide">
          <h2 id="dash-support-guide">Setup guide</h2>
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
      <DashboardHeading title={dashboardLinks.support.label} />
      <DashboardContent render={SupportContent} />
    </>
  );
}
