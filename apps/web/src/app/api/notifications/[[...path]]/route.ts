import { NextRequest } from "next/server";
import { UUID, badRequest, forwardJson, notFound } from "@/lib/auth/server/proxy-json";

type Context = { params: Promise<{ path?: string[] }> };
const UUID_ONLY = /^[a-f0-9-]{36}$/i;

/** Only these query parameters are forwarded, each validated. */
function listQuery(request: NextRequest) {
  const query = new URLSearchParams();
  for (const [key, value] of request.nextUrl.searchParams) {
    if (key === "limit" && /^\d{1,2}$/.test(value)) query.set(key, value);
    else if (key === "cursor" && UUID_ONLY.test(value)) query.set(key, value);
    else if (key === "unreadOnly" && (value === "true" || value === "false"))
      query.set(key, value);
    else return null;
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

// Allow-list. Everything else is a 404 so the BFF is not an open proxy.
async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  const [head, tail] = path;

  if (path.length === 0 && method === "GET") {
    const query = listQuery(request);
    return query === null
      ? badRequest()
      : forwardJson(request, `/notifications${query}`, false);
  }
  if (path.length === 1 && head === "unread-count" && method === "GET") {
    if (request.nextUrl.search) return badRequest();
    return forwardJson(request, "/notifications/unread-count", false);
  }
  if (path.length === 1 && head === "read-all" && method === "POST")
    return forwardJson(request, "/notifications/read-all", true);
  if (path.length === 2 && tail === "read" && method === "POST" && UUID.test(head))
    return forwardJson(request, `/notifications/${head}/read`, true);
  return notFound();
}
export const GET = route;
export const POST = route;
