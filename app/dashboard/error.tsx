"use client";

export default function DashboardError({ retry }: { retry: () => void }) {
  return <section className="surface dash-info-panel" aria-labelledby="dashboard-error">
    <h1 id="dashboard-error">This page is temporarily unavailable</h1>
    <p>Try loading the page again.</p>
    <button type="button" className="button button--secondary" onClick={retry}>Try again</button>
  </section>;
}
