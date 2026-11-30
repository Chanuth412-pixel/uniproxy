import type { Metadata } from "next";
import { AuthPage } from "../../../components/auth/auth-page";
import type { CheckoutParameters } from "../../../lib/catalog/checkout-link";

export const metadata: Metadata = { title: "Login | UniProxy", robots: { index: false, follow: false } };

export default function LoginPage({ searchParams }: { searchParams: Promise<CheckoutParameters> }) {
  return <AuthPage mode="login" searchParams={searchParams} />;
}
