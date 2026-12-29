import { readRequestUser } from "../../../../lib/auth/authorization.server";
import { isCustomerTesting } from "../../../../lib/customer-mode.server";
import { getDatabase } from "../../../../lib/db.server";
import { readCustomerProxyCredential } from "../../../../lib/fulfillment/proxy-credentials.server";

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isCustomerTesting()) return new Response(null, { status: 404, headers: privateHeaders });
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return new Response(null, { status: 404, headers: privateHeaders });
  }

  try {
    const user = await readRequestUser();
    if (!user || user.role !== "CUSTOMER") return new Response(null, { status: 404, headers: privateHeaders });
    const { id } = await params;
    const credential = await readCustomerProxyCredential(getDatabase(), user, id);
    if (!credential) return new Response(null, { status: 404, headers: privateHeaders });
    return Response.json(credential, {
      headers: { ...privateHeaders, "Content-Disposition": 'attachment; filename="uniproxy-credentials.json"' },
    });
  } catch {
    return new Response("Proxy credentials are currently unavailable.", { status: 503, headers: privateHeaders });
  }
}
