import type { Metadata } from "next";
import { DashboardContent, DashboardHeading, type DashboardUser } from "../../components/dashboard/dashboard-page";
import { dashboardLinks } from "../../components/dashboard/navigation";
import { ThemeControl } from "../../components/dashboard/theme-control";
import { PasswordForm } from "../../components/dashboard/password-form";

export const metadata: Metadata = { title: dashboardLinks.settings.label };

const membershipDate = new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" });

function SettingsPanels({ email, role, createdAt }: DashboardUser) {
  return (
    <div className="dash-panel-grid">
      <section className="surface dash-info-panel" aria-labelledby="dash-account-details">
        <h2 id="dash-account-details">Account details</h2>
        <dl className="dash-details">
          <div><dt>Email address</dt><dd>{email}</dd></div>
          <div><dt>Account type</dt><dd>{role === "ADMIN" ? "Administrator" : "Customer"}</dd></div>
          <div><dt>Member since</dt><dd><time dateTime={createdAt.toISOString()}>{membershipDate.format(createdAt)}</time></dd></div>
        </dl>
      </section>
      <section className="surface dash-info-panel" aria-labelledby="dash-security">
        <h2 id="dash-security">Password</h2>
        <PasswordForm />
      </section>
      <section className="surface dash-info-panel" aria-labelledby="dash-appearance">
        <h2 id="dash-appearance">Appearance</h2>
        <p>Saved in this browser only.</p>
        <ThemeControl />
      </section>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <DashboardHeading title={dashboardLinks.settings.label} />
      <DashboardContent render={SettingsPanels} />
    </>
  );
}
