import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { proxyWithSession } from "@/lib/auth/server/session";
import { readBodyLimited } from "./read-body";

export const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// Room for the longest chat message in multi-byte text.
const MAX_BODY = 32 * 1024;

/**
 * Forwards one allow-listed JSON request to the API with the session's bearer
 * token. `target` is the already-validated upstream path (with query string).
 */
export async function forwardJson(
  request: NextRequest,
  target: string,
  withBody: boolean,
) {
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:3000";
  let payload: string | undefined;
  return proxyWithSession(request, async (session) => {
    if (withBody && payload === undefined) {
      const bytes = await readBodyLimited(request, MAX_BODY, {
        optional: true,
      });
      payload = bytes.toString("utf8");
    }
    return fetch(`${base}/api/v1${target}`, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        ...(withBody ? { "Content-Type": "application/json" } : {}),
      },
      ...(withBody ? { body: payload } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  });
}

export const notFound = () => NextResponse.json({}, { status: 404 });
export const badRequest = () => NextResponse.json({}, { status: 400 });
