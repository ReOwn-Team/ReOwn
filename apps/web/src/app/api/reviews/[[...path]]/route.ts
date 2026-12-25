import { NextRequest, NextResponse } from "next/server";
import { clientIdentityHeaders } from "@/lib/auth/server/client-identity";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Context = { params: Promise<{ path?: string[] }> };

/** Public: reputation and reviews of a user. Only GET /reviews/users/:id is exposed. */
export async function GET(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  if (path.length !== 2 || path[0] !== "users" || !uuid.test(path[1]))
    return NextResponse.json({}, { status: 404 });
  const limit = request.nextUrl.searchParams.get("limit");
  const url = new URL(
    `${process.env.API_INTERNAL_URL ?? "http://localhost:3000"}/api/v1/reviews/users/${path[1]}`,
  );
  if (limit && /^[1-9]\d{0,1}$/.test(limit)) url.searchParams.set("limit", limit);
  try {
    const response = await fetch(url, {
      headers: clientIdentityHeaders(request),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    return new NextResponse(await response.arrayBuffer(), {
      status: response.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({}, { status: 503 });
  }
}
