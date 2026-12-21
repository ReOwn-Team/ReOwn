import { NextRequest, NextResponse } from "next/server";
import { proxyWithSession } from "@/lib/auth/server/session";
import { SessionFailure } from "@/lib/auth/server/store";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const statuses = ["open", "in_review", "resolved", "dismissed"];
type Context = { params: Promise<{ path?: string[] }> };

// Allowed (admin only, enforced again by the API):
//   GET reports | GET reports/:id | POST reports/:id/(assign|resolve|resolve-dispute)
//   GET,POST banned-keywords | DELETE banned-keywords/:id
async function route(request: NextRequest, context: Context) {
    const path = (await context.params).path ?? [];
    const [head, id, action] = path;
    const m = request.method;
    const allowed =
        (head === "reports" &&
            ((m === "GET" && (path.length === 1 || (path.length === 2 && uuid.test(id)))) ||
                (m === "POST" &&
                    path.length === 3 &&
                    uuid.test(id) &&
                    (action === "assign" ||
                        action === "resolve" ||
                        action === "resolve-dispute")))) ||
        (head === "banned-keywords" &&
            ((path.length === 1 && (m === "GET" || m === "POST")) ||
                (path.length === 2 && uuid.test(id) && m === "DELETE")));
    const notFound = () =>
        NextResponse.json({}, { status: 404, headers: { "Cache-Control": "no-store" } });
    if (!allowed) return notFound();
    const query = new URLSearchParams();
    for (const [key, value] of request.nextUrl.searchParams) {
        const ok =
            m === "GET" &&
            path.length === 1 &&
            head === "reports" &&
            !query.has(key) &&
            ((key === "status" && statuses.includes(value)) ||
                (key === "cursor" && uuid.test(value)) ||
                (key === "limit" && /^[1-9]\d*$/.test(value) && Number(value) <= 100));
        if (!ok) return NextResponse.json({}, { status: 400 });
        query.set(key, value);
    }
    const url = new URL(
        `${process.env.API_INTERNAL_URL ?? "http://localhost:3000"}/api/v1/admin/${path.join("/")}`,
    );
    url.search = query.toString();
    const hasBody = m === "POST" && !(head === "reports" && action === "assign");
    let payload: Buffer | undefined;
    return proxyWithSession(request, async (session) => {
        if (hasBody && payload === undefined) {
            const reader = request.body?.getReader();
            if (!reader) throw new SessionFailure(400);
            const chunks: Uint8Array[] = [];
            let length = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                length += value.length;
                if (length > 8192) {
                    await reader.cancel();
                    throw new SessionFailure(413);
                }
                chunks.push(value);
            }
            payload = Buffer.concat(chunks);
        }
        return fetch(url, {
            method: m,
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
