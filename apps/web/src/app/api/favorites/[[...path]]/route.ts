import { NextRequest } from "next/server";
import {
  UUID,
  badRequest,
  forwardJson,
  notFound,
} from "@/lib/auth/server/proxy-json";

type Context = { params: Promise<{ path?: string[] }> };

async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  const [first] = path;
  if (path.length === 0) {
    if (method !== "GET") return notFound();
    const cursor = request.nextUrl.searchParams.get("cursor");
    const limit = request.nextUrl.searchParams.get("limit");
    if (
      (cursor !== null && !UUID.test(cursor)) ||
      (limit !== null && !/^\d{1,2}$/.test(limit))
    )
      return badRequest();
    const query = new URLSearchParams();
    if (cursor) query.set("cursor", cursor);
    if (limit) query.set("limit", limit);
    const text = query.toString();
    return forwardJson(request, `/favorites${text ? `?${text}` : ""}`, false);
  }
  if (path.length === 1 && first === "ids")
    return method === "GET"
      ? forwardJson(request, "/favorites/ids", false)
      : notFound();
  if (path.length === 1 && UUID.test(first) && (method === "PUT" || method === "DELETE"))
    return forwardJson(request, `/favorites/${first}`, false);
  return notFound();
}
export const GET = route;
export const PUT = route;
export const DELETE = route;
