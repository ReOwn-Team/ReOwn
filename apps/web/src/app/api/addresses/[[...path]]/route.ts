import { NextRequest } from "next/server";
import { UUID, forwardJson, notFound } from "@/lib/auth/server/proxy-json";

type Context = { params: Promise<{ path?: string[] }> };

async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  const [id, action] = path;
  if (path.length === 0) {
    if (method === "GET") return forwardJson(request, "/addresses", false);
    if (method === "POST") return forwardJson(request, "/addresses", true);
    return notFound();
  }
  if (!UUID.test(id)) return notFound();
  if (path.length === 1) {
    if (method === "GET") return forwardJson(request, `/addresses/${id}`, false);
    if (method === "PATCH") return forwardJson(request, `/addresses/${id}`, true);
    if (method === "DELETE")
      return forwardJson(request, `/addresses/${id}`, false);
    return notFound();
  }
  if (path.length === 2 && action === "default" && method === "POST")
    return forwardJson(request, `/addresses/${id}/default`, false);
  return notFound();
}
export const GET = route;
export const POST = route;
export const PATCH = route;
export const DELETE = route;
