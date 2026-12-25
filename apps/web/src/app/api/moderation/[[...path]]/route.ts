import { NextRequest, NextResponse } from "next/server";
import { proxyWithSession } from "@/lib/auth/server/session";
import { readBodyLimited } from "@/lib/auth/server/read-body";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Context = { params: Promise<{ path?: string[] }> };

// Allowed: POST reports | GET blocks | POST,DELETE blocks/:uuid
async function route(request: NextRequest, context: Context) {
    const path = (await context.params).path ?? [];
    const [head, id] = path;
    const allowed =
        (head === "reports" && path.length === 1 && request.method === "POST") ||
        (head === "blocks" && path.length === 1 && request.method === "GET") ||
        (head === "blocks" &&
            path.length === 2 &&
            uuid.test(id) &&
            (request.method === "POST" || request.method === "DELETE"));
    if (!allowed || request.nextUrl.search)
        return NextResponse.json(
            {},
            { status: 404, headers: { "Cache-Control": "no-store" } },
        );
    const url = `${process.env.API_INTERNAL_URL ?? "http://localhost:3000"}/api/v1/${path.join("/")}`;
    let payload: Buffer | undefined;
    return proxyWithSession(request, async (session) => {
        if (head === "reports" && payload === undefined) {
            payload = await readBodyLimited(request, 8192);
        }
        return fetch(url, {
            method: request.method,
            headers: {
                Authorization: `Bearer ${session.accessToken}`,
                ...(payload ? { "Content-Type": "application/json" } : {}),
            },
            ...(payload ? { body: new Uint8Array(payload) } : {}),
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
        });
    });
}
export const GET = route;
export const POST = route;
export const DELETE = route;
