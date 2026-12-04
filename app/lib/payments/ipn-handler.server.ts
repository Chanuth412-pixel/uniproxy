
import "server-only";

import type { PrismaClient } from "../../generated/prisma/client";

import {
  recordVerifiedPaymentIpn,
  PaymentPersistenceError,
} from "./payment-store.server";

const MAX_BODY_SIZE = 64 * 1024;

export async function receiveSandboxIpn(
  database: PrismaClient,
  request: Request,
  secret: string,
): Promise<Response> {
  // Reject requests if the IPN secret is not configured.
  if (!secret.trim()) {
    return Response.json(
      { error: "Callback unavailable" },
      { status: 503 },
    );
  }

  if (!request.body) {
    return Response.json(
      { error: "Missing request body" },
      { status: 400 },
    );
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });

  let rawPayload = "";
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_SIZE) {
        await reader.cancel().catch(() => {});

        return Response.json(
          { error: "Payload too large" },
          { status: 413 },
        );
      }

      rawPayload += decoder.decode(value, {
        stream: true,
      });
    }

    rawPayload += decoder.decode();
  } catch {
    return Response.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  } finally {
    reader.releaseLock();
  }

  // Check the basic structure of the payload.
  let payload: unknown;

  try {
    payload = JSON.parse(rawPayload);
  } catch {
    return Response.json(
      { error: "Invalid JSON" },
      { status: 400 },
    );
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !("payment_id" in payload)
  ) {
    return Response.json(
      { error: "Invalid payment payload" },
      { status: 400 },
    );
  }

  const paymentId = payload.payment_id;

  const validPaymentId =
    (typeof paymentId === "string" &&
      paymentId.length > 0 &&
      paymentId.trim() === paymentId) ||
    (typeof paymentId === "number" &&
      Number.isSafeInteger(paymentId) &&
      paymentId >= 0);

  if (!validPaymentId) {
    return Response.json(
      { error: "Invalid payment identifier" },
      { status: 400 },
    );
  }

  try {
    // Verify the signature and store the event.
    await recordVerifiedPaymentIpn(
      database,
      "SANDBOX",
      rawPayload,
      request.headers,
      secret,
    );

    return Response.json(
      { received: true },
      { status: 200 },
    );
  } catch (error) {
    if (
      error instanceof PaymentPersistenceError &&
      error.code === "invalid_signature"
    ) {
      return Response.json(
        { error: "Invalid signature" },
        { status: 401 },
      );
    }

    // Do not acknowledge an event that could not be saved.
    return Response.json(
      { error: "Callback processing unavailable" },
      { status: 503 },
    );
  }
}
