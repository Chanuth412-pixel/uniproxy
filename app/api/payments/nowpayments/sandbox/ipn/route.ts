
import { getDatabase } from "../../../../../lib/db.server";

import {
  receiveSandboxIpn,
} from "../../../../../lib/payments/ipn-handler.server";
import { readNowPaymentsSandboxIpnSecret } from "../../../../../lib/payments/nowpayments.server";

export async function POST(request: Request) {
  const secret = readNowPaymentsSandboxIpnSecret();
  if (!secret) {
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
