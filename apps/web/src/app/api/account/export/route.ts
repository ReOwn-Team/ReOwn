import { NextRequest, NextResponse } from "next/server";
import { clientIdentityHeaders } from "@/lib/auth/server/client-identity";
import { proxyWithSession } from "@/lib/auth/server/session";

export async function GET(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({}, { status: 403 });
  const response = await proxyWithSession(request, (session) =>
    fetch(
      `${(process.env.API_INTERNAL_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/v1/users/me/export`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          ...clientIdentityHeaders(request),
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      },
    ),
  );
  if (response.ok)
    response.headers.set(
      "Content-Disposition",
      'attachment; filename="reown-data.json"',
    );
  return response;
}
