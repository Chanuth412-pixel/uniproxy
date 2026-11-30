import type { Metadata } from "next";
import { AuthPage } from "../../../components/auth/auth-page";
import type { CheckoutParameters } from "../../../lib/catalog/checkout-link";

export const metadata: Metadata = { title: "Create an Account | UniProxy", robots: { index: false, follow: false } };

export default function RegisterPage({ searchParams }: { searchParams: Promise<CheckoutParameters> }) {
  return <AuthPage mode="register" searchParams={searchParams} />;
}
