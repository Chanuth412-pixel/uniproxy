import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { getDatabase } from "../db.server";

const proxyKeyPattern = /^[a-f0-9]{64}$/i;

async function readTrustedClientIp() {
  const ipHeader = process.env.AUTH_CLIENT_IP_HEADER;
  const proxyKey = process.env.AUTH_TRUSTED_PROXY_KEY;
  if (!ipHeader || !/^[a-z0-9-]+$/i.test(ipHeader) || !proxyKey || !proxyKeyPattern.test(proxyKey)) return null;

  const requestHeaders = await headers();
  const sentKey = requestHeaders.get("x-uniproxy-proxy-key");
  if (!sentKey || !proxyKeyPattern.test(sentKey)
    || !timingSafeEqual(Buffer.from(sentKey, "hex"), Buffer.from(proxyKey, "hex"))) return null;

  const address = requestHeaders.get(ipHeader)?.trim();
  if (!address || address.includes("%")) return null;

  const family = isIP(address);
  if (family === 4) return address;
  if (family === 6) return new URL(`http://[${address}]/`).hostname.slice(1, -1);
  return null;
}

async function incrementBucket(bucket: string, limit: number) {
  const key = createHash("sha256").update(bucket).digest("hex");
  const [row] = await getDatabase().$queryRaw<{ attempts: number }[]>`
    INSERT INTO "AuthRateLimit" ("key", "attempts", "resetAt")
    VALUES (${key}, 1, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "AuthRateLimit"."resetAt" <= CURRENT_TIMESTAMP THEN 1
        ELSE LEAST("AuthRateLimit"."attempts" + 1, ${limit + 1}::integer) END,
      "resetAt" = CASE WHEN "AuthRateLimit"."resetAt" <= CURRENT_TIMESTAMP
        THEN EXCLUDED."resetAt" ELSE "AuthRateLimit"."resetAt" END
    RETURNING "attempts"
  `;
  return row !== undefined && row.attempts <= limit;
}

export async function allowAuthenticationAttempt(mode: "login" | "register", email: string) {
  const clientIp = await readTrustedClientIp();
  const sourceAllowed = await incrementBucket(`source:${clientIp ?? "shared"}`, clientIp ? 30 : 120);
  return sourceAllowed && await incrementBucket(`account:${mode}:${email}`, mode === "login" ? 8 : 5);
}

export function allowPasswordChangeAttempt(userId: string) {
  return incrementBucket(`password-change:${userId}`, 5);
}
