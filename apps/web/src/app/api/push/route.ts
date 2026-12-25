import { NextRequest, NextResponse } from "next/server";
import { proxyWithSession } from "@/lib/auth/server/session";
import { readBodyLimited } from "@/lib/auth/server/read-body";
import { SessionFailure } from "@/lib/auth/server/store";

export function GET() {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    return NextResponse.json(
        {
            publicKey:
                publicKey && /^[A-Za-z0-9_-]{87}$/.test(publicKey)
                    ? publicKey
                    : null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
    );
}

async function forward(request: NextRequest) {
    let body: string;
    try {
        body = (await readBodyLimited(request, 4096)).toString("utf8");
        JSON.parse(body);
    } catch (error) {
        return NextResponse.json(
            {},
            { status: error instanceof SessionFailure ? error.status : 400 },
        );
    }
    const base = (
        process.env.API_INTERNAL_URL ?? "http://localhost:3000"
    ).replace(/\/+$/, "");
    return proxyWithSession(request, (session) =>
        fetch(`${base}/api/v1/push/subscriptions`, {
            method: request.method,
            headers: {
                Authorization: `Bearer ${session.accessToken}`,
                "Content-Type": "application/json",
            },
            body,
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(8000),
        }),
    );
}
export const POST = forward;
export const DELETE = forward;
