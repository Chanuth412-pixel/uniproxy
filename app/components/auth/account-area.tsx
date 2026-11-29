import type { ReactNode } from "react";
import { logout } from "../../lib/auth/actions";

export function AccountArea({ email, heading, children }: {
  email: string;
  heading: string;
  children: ReactNode;
}) {
  return (
    <div className="surface checkout-details">
      <h2>{heading}</h2>
      <p>Signed in as {email}.</p>
      <div className="hero-actions">
        {children}
        <form action={logout}>
          <button className="button button--secondary" type="submit">Log out</button>
        </form>
      </div>
    </div>
  );
}
