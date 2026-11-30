import { configDotenv } from "dotenv";

async function main() {
  const local: Record<string, string> = { DOTENV_CONFIG_QUIET: "true", DOTENV_CONFIG_DEBUG: "false" };
  configDotenv({ path: [".env.local", ".env"], processEnv: local, quiet: true });
  for (const name of ["CATPROXIES_API_KEY", "CATPROXIES_REQUEST_TIMEOUT_MS", "PROXY_MARKUP_PERCENT"]) {
    if (process.env[name] === undefined && local[name] !== undefined) process.env[name] = local[name];
  }

  const { verifySupplierIntegration } = await import("./supplier-verification");
  const result = await verifySupplierIntegration();
  console.log(result.lines.join("\n"));
  if (!result.ok) process.exitCode = 1;
}

main().catch(() => {
  console.error("Could not complete supplier verification. Check the local supplier and pricing configuration.");
  process.exitCode = 1;
});
