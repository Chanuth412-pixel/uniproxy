import { loadEnvFile } from "node:process";

async function main() {
  loadEnvFile(".env");

  const { verifySupplierIntegration } = await import("./supplier-verification");
  const result = await verifySupplierIntegration({ includePackageMetadata: process.argv.includes("--package-metadata") });
  console.log(result.lines.join("\n"));
  if (!result.ok) process.exitCode = 1;
}

main().catch(() => {
  console.error("Could not complete supplier verification. Check the local supplier and pricing configuration.");
  process.exitCode = 1;
});
