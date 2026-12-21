import type { NextRequest } from "next/server";
import { clientIdentityHeaders } from "@/lib/auth/server/client-identity";
import { proxyWithSession } from "@/lib/auth/server/session";
import { SessionFailure } from "@/lib/auth/server/store";

// Authenticated password change. The browser never sees the access token; the
// API keeps this session and revokes every other one.
export async function POST(request: NextRequest) {
    let payload: Buffer | undefined;
    return proxyWithSession(request, async (session) => {
        if (payload === undefined) {
            const reader = request.body?.getReader();
            if (!reader) throw new SessionFailure(400);
            const chunks: Uint8Array[] = [];
            let length = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                length += value.length;
                if (length > 4096) {
                    await reader.cancel();
                    throw new SessionFailure(413);
                }
                chunks.push(value);
            }
            payload = Buffer.concat(chunks);
        }
        return fetch(
            `${(process.env.API_INTERNAL_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/v1/users/me/password`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${session.accessToken}`,
                    "Content-Type": "application/json",
                    ...clientIdentityHeaders(request),
                },
                body: new Uint8Array(payload),
                cache: "no-store",
                redirect: "error",
                signal: AbortSignal.timeout(15000),
            },
        );
    });
}
