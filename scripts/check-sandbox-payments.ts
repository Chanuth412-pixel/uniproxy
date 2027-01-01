import { inspectNowPaymentsSandboxConfiguration } from "../app/lib/payments/nowpayments.server";

const problems = inspectNowPaymentsSandboxConfiguration();
if (process.env.UNIPROXY_CUSTOMER_MODE?.trim() !== "testing") problems.push("UNIPROXY_CUSTOMER_MODE");
if (process.env.UNIPROXY_SANDBOX_CHECKOUT_ENABLED?.trim() !== "true") problems.push("UNIPROXY_SANDBOX_CHECKOUT_ENABLED");
if (process.env.UNIPROXY_CATALOG_SOURCE?.trim() !== "catproxies") problems.push("UNIPROXY_CATALOG_SOURCE");
if (!process.env.CATPROXIES_API_KEY?.trim()) problems.push("CATPROXIES_API_KEY");
if (!process.env.DATABASE_URL?.trim()) problems.push("DATABASE_URL");

console.log(JSON.stringify({ configurationValid: problems.length === 0, problems }));
if (problems.length) process.exitCode = 1;
