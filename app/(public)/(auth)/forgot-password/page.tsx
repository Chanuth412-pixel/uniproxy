import type { Metadata } from "next";
import { AuthPage } from "../../../components/auth/auth-page";
import type { CheckoutParameters } from "../../../lib/catalog/checkout-link";

export const metadata: Metadata = { title: "Password Recovery | UniProxy", robots: { index: false, follow: false } };

export default function ForgotPasswordPage({ searchParams }: { searchParams: Promise<CheckoutParameters> }) {
  return <AuthPage mode="recovery" searchParams={searchParams} />;
}
