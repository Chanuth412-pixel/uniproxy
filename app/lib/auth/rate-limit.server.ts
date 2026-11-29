import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { getDatabase } from "../db.server";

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
  const ipHeader = process.env.AUTH_CLIENT_IP_HEADER;
  const address = ipHeader && /^[a-z0-9-]+$/i.test(ipHeader) ? (await headers()).get(ipHeader)?.trim() : undefined;
  const clientIp = address && isIP(address) ? address : null;
  const sourceAllowed = await incrementBucket(`source:${clientIp ?? "shared"}`, clientIp ? 30 : 120);
  return sourceAllowed && await incrementBucket(`account:${mode}:${email}`, mode === "login" ? 8 : 5);
}
