import { NextRequest, NextResponse } from "next/server";
import { proxyWithSession } from "@/lib/auth/server/session";
import { SessionFailure } from "@/lib/auth/server/store";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const actions = new Set([
  "confirm",
  "handover",
  "receive",
  "cancel",
  "dispute",
  "reviews",
]);
type Context = { params: Promise<{ path?: string[] }> };

async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  const allowed =
    method === "GET"
      ? path.length === 0 ||
        (path.length === 1 && uuid.test(path[0])) ||
        (path.length === 2 && uuid.test(path[0]) && path[1] === "reviews")
      : method === "POST"
        ? path.length === 0 ||
          (path.length === 2 && uuid.test(path[0]) && actions.has(path[1]))
        : false;
  if (!allowed) return NextResponse.json({}, { status: 404 });

  const query = new URLSearchParams();
  if (method === "GET" && path.length === 0) {
    for (const [key, value] of request.nextUrl.searchParams) {
      if (!["role", "status", "limit"].includes(key) || query.has(key))
        return NextResponse.json({}, { status: 400 });
      query.set(key, value);
    }
  }
  const url = new URL(
    `${process.env.API_INTERNAL_URL ?? "http://localhost:3000"}/api/v1/orders${path.length ? "/" + path.join("/") : ""}`,
  );
  url.search = query.toString();

  return proxyWithSession(request, async (session) => {
    let payload: Buffer | undefined;
    if (method === "POST") {
      const chunks: Uint8Array[] = [];
      let length = 0;
      const reader = request.body?.getReader();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 16384) {
            await reader.cancel();
            throw new SessionFailure(413);
          }
          chunks.push(value);
        }
      }
      payload = Buffer.concat(chunks);
    }
    return fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        ...(payload?.length ? { "Content-Type": "application/json" } : {}),
      },
      ...(payload?.length ? { body: new Uint8Array(payload) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  });
}
export const GET = route;
export const POST = route;
