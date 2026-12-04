
import { getDatabase } from "../../../../../lib/db.server";

import {
  receiveSandboxIpn,
} from "../../../../../lib/payments/ipn-handler.server";


export async function POST(request: Request) {
  const enabled = process.env.NOWPAYMENTS_ENABLED;
  const environment =
    process.env.NOWPAYMENTS_ENVIRONMENT?.trim() || "sandbox";

  const secret =
    process.env.NOWPAYMENTS_SANDBOX_IPN_SECRET;

  if (
    enabled !== "true" ||
    environment !== "sandbox" ||
    !secret?.trim()
  ) {
    return Response.json(
      { error: "Callback unavailable" },
      { status: 503 },
    );
  }

  try {
    return await receiveSandboxIpn(
      getDatabase(),
      request,
      secret,
    );
  } catch {
    return Response.json(
      { error: "Callback processing unavailable" },
      { status: 503 },
    );
  }
}
