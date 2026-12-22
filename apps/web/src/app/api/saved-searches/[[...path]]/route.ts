import { NextRequest } from "next/server";
import { UUID, forwardJson, notFound } from "@/lib/auth/server/proxy-json";

type Context = { params: Promise<{ path?: string[] }> };

async function route(request: NextRequest, context: Context) {
  const path = (await context.params).path ?? [];
  const method = request.method;
  if (path.length === 0 && (method === "GET" || method === "POST"))
    return forwardJson(request, "/saved-searches", method === "POST");
  if (path.length === 1 && UUID.test(path[0])) {
    if (method === "DELETE")
      return forwardJson(request, `/saved-searches/${path[0]}`, false);
    if (method === "PATCH")
      return forwardJson(request, `/saved-searches/${path[0]}`, true);
  }
  return notFound();
}
export const GET = route;
export const POST = route;
export const PATCH = route;
export const DELETE = route;
