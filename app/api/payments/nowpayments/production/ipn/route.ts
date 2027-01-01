import { getDatabase } from "../../../../../lib/db.server";
import { receiveNowPaymentsIpn } from "../../../../../lib/payments/ipn-handler.server";
import { readNowPaymentsProductionIpnSecret } from "../../../../../lib/payments/nowpayments.server";

export async function POST(request: Request) {
  const secret = readNowPaymentsProductionIpnSecret();
  if (!secret) return Response.json({ error: "Callback unavailable" }, { status: 503 });

  try {
    return await receiveNowPaymentsIpn(getDatabase(), "PRODUCTION", request, secret);
  } catch {
    return Response.json({ error: "Callback processing unavailable" }, { status: 503 });
  }
}
