import "server-only";

import type { PaymentEnvironment, PrismaClient } from "../../generated/prisma/client";
import { BodyTooLargeError, readBoundedUtf8 } from "../http/body.server";
import { readNowPaymentsIpnSignature } from "./ipn-signature.server";
import { recordVerifiedPaymentIpn, PaymentPersistenceError } from "./payment-store.server";

const MAX_BODY_SIZE = 64 * 1024;

export function receiveSandboxIpn(database: PrismaClient, request: Request, secret: string, deadline?: AbortSignal) {
  return receiveNowPaymentsIpn(database, "SANDBOX", request, secret, deadline);
}

export async function receiveNowPaymentsIpn(
  database: PrismaClient,
  environment: PaymentEnvironment,
  request: Request,
  secret: string,
  deadline = AbortSignal.timeout(5_000),
): Promise<Response> {
  if (!secret.trim()) return Response.json({ error: "Callback unavailable" }, { status: 503 });
  if (!request.body) return Response.json({ error: "Missing request body" }, { status: 400 });
  if (!readNowPaymentsIpnSignature(request.headers)) {
    void request.body.cancel().catch(() => {});
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  const signal = AbortSignal.any([request.signal, deadline]);
  let rawPayload: string;
  try {
    rawPayload = await readBoundedUtf8(request, MAX_BODY_SIZE, signal);
  } catch (error) {
    if (error instanceof BodyTooLargeError) return Response.json({ error: "Payload too large" }, { status: 413 });
    if (signal.aborted) return Response.json({ error: "Request body timed out" }, { status: 408 });
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawPayload);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("payment_id" in payload)) {
    return Response.json({ error: "Invalid payment payload" }, { status: 400 });
  }
  const id = payload.payment_id;
  if (!((typeof id === "string" && id.length > 0 && id.trim() === id)
    || (typeof id === "number" && Number.isSafeInteger(id) && id >= 0))) {
    return Response.json({ error: "Invalid payment identifier" }, { status: 400 });
  }

  try {
    await recordVerifiedPaymentIpn(database, environment, rawPayload, request.headers, secret);
    return Response.json({ received: true }, { status: 200 });
  } catch (error) {
    if (error instanceof PaymentPersistenceError && error.code === "invalid_signature") {
      return Response.json({ error: "Invalid signature" }, { status: 401 });
    }
    return Response.json({ error: "Callback processing unavailable" }, { status: 503 });
  }
}
