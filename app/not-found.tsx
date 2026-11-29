import { ButtonLink } from "./components/ui";

export default function NotFound() {
  return (
    <main id="main" className="catalog-page checkout-page">
      <div className="shell pricing-shell catalog-title">
        <h1>Page unavailable</h1>
        <p>Browse the current proxy plans and pricing.</p>
        <ButtonLink href="/pricing">View pricing</ButtonLink>
      </div>
    </main>
  );
}
