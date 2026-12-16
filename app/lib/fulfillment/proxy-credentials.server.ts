import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client";
import { isOrderUuid } from "../orders/order-request";

const keyIdPattern = /^[A-Za-z0-9_-]{1,32}$/;
const mockCredentialLifetimeMs = 24 * 60 * 60_000;

type CredentialKeys = { activeId: string; activeKey: Buffer; keys: ReadonlyMap<string, Buffer> };
type SimulatedProxyCredential = {
  host: string;
  port: number;
  protocol: "http";
  username: string;
  password: string;
};

function configuredKeys(): CredentialKeys | null {
  const activeId = process.env.UNIPROXY_PROXY_CREDENTIAL_KEY_ID?.trim() ?? "";
  const raw = process.env.UNIPROXY_PROXY_CREDENTIAL_KEYS?.trim() ?? "";
  if (!activeId && !raw) return null;

  try {
    const encoded: unknown = JSON.parse(raw);
    if (!encoded || typeof encoded !== "object" || Array.isArray(encoded)) throw new Error();
    const keys = new Map<string, Buffer>();
    for (const [id, key] of Object.entries(encoded)) {
      if (!keyIdPattern.test(id) || typeof key !== "string" || !/^[a-f0-9]{64}$/i.test(key)) throw new Error();
      keys.set(id, Buffer.from(key, "hex"));
    }
    const activeKey = keys.get(activeId);
    if (!activeKey) throw new Error();
    return { activeId, activeKey, keys };
  } catch {
    throw new Error("Proxy credential encryption is misconfigured.");
  }
}

function associatedData(orderId: string, keyId: string, expiresAt: Date) {
  return Buffer.from(`uniproxy:proxy:v1:${orderId}:${keyId}:${expiresAt.toISOString()}`, "utf8");
}

export async function saveSimulatedProxyCredential(tx: Prisma.TransactionClient, orderId: string, now: Date) {
  const config = configuredKeys();
  if (!config) return;
  const keyId = config.activeId;
  const expiresAt = new Date(now.getTime() + mockCredentialLifetimeMs);
  const nonce = randomBytes(12);
  const credential: SimulatedProxyCredential = {
    host: "proxy.uniproxy.invalid", port: 8080, protocol: "http",
    username: randomBytes(12).toString("hex"), password: randomBytes(24).toString("hex"),
  };
  const cipher = createCipheriv("aes-256-gcm", config.activeKey, nonce, { authTagLength: 16 });
  cipher.setAAD(associatedData(orderId, keyId, expiresAt));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credential), "utf8"), cipher.final()]);
  await tx.proxyCredential.create({
    data: { orderId, keyId, nonce, ciphertext, tag: cipher.getAuthTag(), createdAt: now, expiresAt },
  });
}

export async function readCustomerProxyCredential(
  database: Pick<Prisma.TransactionClient, "proxyCredential">,
  customer: { id: string; role: string },
  orderId: string,
) {
  if (customer.role !== "CUSTOMER" || !isOrderUuid(customer.id) || !isOrderUuid(orderId)) return null;

  const row = await database.proxyCredential.findFirst({
    where: {
      orderId, expiresAt: { gt: new Date() },
      fulfillment: { status: "COMPLETED", executionMode: "SIMULATED", payment: { deliverySuspendedAt: null }, order: {
        customerId: customer.id, customer: { role: "CUSTOMER" }, status: "PAID", paymentEnvironment: "SANDBOX",
      } },
    },
  });
  if (!row) return null;

  try {
    const key = configuredKeys()?.keys.get(row.keyId);
    if (!key) throw new Error();
    const cipher = createDecipheriv("aes-256-gcm", key, row.nonce, { authTagLength: 16 });
    cipher.setAAD(associatedData(row.orderId, row.keyId, row.expiresAt));
    cipher.setAuthTag(row.tag);
    const plaintext = Buffer.concat([cipher.update(row.ciphertext), cipher.final()]);
    const credential = JSON.parse(plaintext.toString("utf8")) as SimulatedProxyCredential;
    return { environment: "sandbox", expiresAt: row.expiresAt.toISOString(), proxy: credential };
  } catch {
    throw new Error("Proxy credentials are temporarily unavailable.");
  }
}
