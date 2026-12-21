import { NextRequest, NextResponse } from "next/server";
import { UUID, badRequest, forwardJson, notFound } from "@/lib/auth/server/proxy-json";
import { proxyWithSession } from "@/lib/auth/server/session";
import { SessionFailure } from "@/lib/auth/server/store";

type Context = { params: Promise<{ path?: string[] }> };
const MAX_IMAGE_REQUEST = 6 * 1024 * 1024;
const SAFE_CURSOR = /^[A-Za-z0-9:._-]{1,100}$/;

/** Only these query parameters are forwarded, each validated. */
function listQuery(request: NextRequest, names: string[]) {
  const query = new URLSearchParams();
  for (const [key, value] of request.nextUrl.searchParams) {
    if (!names.includes(key)) return null;
    if (key === "limit" ? !/^\d{1,3}$/.test(value) : !SAFE_CURSOR.test(value))
      return null;
    query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

async function uploadImage(request: NextRequest, target: string) {
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:3000";
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data;")) return badRequest();
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > MAX_IMAGE_REQUEST)
    return NextResponse.json({}, { status: 413 });
  let payload: Buffer | undefined;
  return proxyWithSession(request, async (session) => {
    if (payload === undefined) {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.length > MAX_IMAGE_REQUEST) throw new SessionFailure(413);
      payload = bytes;
    }
    return fetch(`${base}/api/v1${target}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": type,
      },
      body: new Uint8Array(payload),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  });
}

// Allow-list. Everything else is a 404 so the BFF is not an open proxy.
async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  const [head, id, tail, messageId, images, index] = path;

  if (path.length === 1 && head === "unread-count" && method === "GET") {
    if (request.nextUrl.search) return badRequest();
    return forwardJson(request, "/chat/unread-count", false);
  }
  if (path.length === 1 && head === "realtime-ticket" && method === "POST")
    return forwardJson(request, "/chat/realtime-ticket", true);
  if (head !== "conversations") return notFound();

  if (path.length === 1) {
    if (method === "POST") return forwardJson(request, "/chat/conversations", true);
    if (method === "GET") {
      const query = listQuery(request, ["cursor", "limit"]);
      return query === null
        ? badRequest()
        : forwardJson(request, `/chat/conversations${query}`, false);
    }
    return notFound();
  }
  if (!UUID.test(id)) return notFound();
  const base = `/chat/conversations/${id}`;
  if (path.length === 2 && method === "GET") {
    if (request.nextUrl.search) return badRequest();
    return forwardJson(request, base, false);
  }
  if (path.length === 3) {
    if (tail === "messages" && method === "GET") {
      const query = listQuery(request, ["cursor", "after", "limit"]);
      return query === null
        ? badRequest()
        : forwardJson(request, `${base}/messages${query}`, false);
    }
    if (tail === "messages" && method === "POST")
      return forwardJson(request, `${base}/messages`, true);
    if (tail === "read" && method === "POST")
      return forwardJson(request, `${base}/read`, true);
    if (tail === "block" && (method === "POST" || method === "DELETE"))
      return forwardJson(request, `${base}/block`, method === "POST");
    if (tail === "report" && method === "POST")
      return forwardJson(request, `${base}/report`, true);
    return notFound();
  }
  if (
    path.length === 4 &&
    tail === "messages" &&
    messageId === "image" &&
    method === "POST"
  )
    return uploadImage(request, `${base}/messages/image`);
  if (
    path.length === 6 &&
    tail === "messages" &&
    images === "images" &&
    method === "GET" &&
    UUID.test(messageId) &&
    /^\d{1,2}$/.test(index)
  )
    return forwardJson(
      request,
      `${base}/messages/${messageId}/images/${index}`,
      false,
    );
  return notFound();
}
export const GET = route;
export const POST = route;
export const DELETE = route;
