import type { NextRequest } from "next/server";
import { clientIdentityHeaders } from "@/lib/auth/server/client-identity";
import { readBodyLimited } from "@/lib/auth/server/read-body";
import {
    endSession,
    handleProfile,
    proxyWithSession,
} from "@/lib/auth/server/session";

export const GET = handleProfile;
export const PATCH = handleProfile;

// Account deletion: the API checks the password and any open orders.
export async function DELETE(request: NextRequest) {
    let payload: Buffer | undefined;
    const response = await proxyWithSession(request, async (session) => {
        payload ??= await readBodyLimited(request, 4096);
        return fetch(
            `${(process.env.API_INTERNAL_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/v1/users/me`,
            {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${session.accessToken}`,
                    "Content-Type": "application/json",
                    ...clientIdentityHeaders(request),
                },
                body: new Uint8Array(payload),
                cache: "no-store",
                redirect: "error",
                // Deletion can take a while on the API.
                signal: AbortSignal.timeout(35000),
            },
        );
    });
    return response.status === 204 ? endSession(request) : response;
}
