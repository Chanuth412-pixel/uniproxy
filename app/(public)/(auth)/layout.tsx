import type { ReactNode } from "react";
import "../../components/auth/auth.css";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <main id="main" className="auth-page">{children}</main>;
}
