import { connection } from "next/server";
import { getDatabase } from "../../../lib/db.server";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  await connection();
  try {
    await getDatabase().$queryRaw`SELECT "orderId" FROM "ProxyCredential" LIMIT 0`;
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
