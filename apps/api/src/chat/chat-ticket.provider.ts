import { Injectable, UnauthorizedException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sign, verify } from "jsonwebtoken";
import { z } from "zod";

export const CHAT_TICKET_TTL_SECONDS = 30;
const ISSUER = "reown-api";
const AUDIENCE = "reown-chat-ws";

/**
 * Short-lived, single-use ticket that lets the browser open the chat WebSocket
 * directly against the API. The refresh cookie is path-scoped to /api/v1/auth
 * and access tokens live only in the web server session, so the browser cannot
 * authenticate a cross-origin WebSocket on its own; the BFF mints this ticket
 * from the signed-in session instead. The distinct audience means it can never
 * be used as an access token (and vice versa).
 */
@Injectable()
export class ChatTicketProvider {
    private readonly used = new Map<string, number>();

    /** Read lazily so tooling that builds the module graph (OpenAPI export) needs no secrets. */
    private get secret(): string {
        const secret = process.env.JWT_SECRET;
        if (!secret || Buffer.byteLength(secret.trim()) < 32)
            throw new Error("JWT_SECRET must contain at least 32 bytes");
        return secret;
    }

    issue(userId: string, familyId: string): string {
        return sign({ sid: familyId }, this.secret, {
            algorithm: "HS256",
            subject: userId,
            issuer: ISSUER,
            audience: AUDIENCE,
            expiresIn: CHAT_TICKET_TTL_SECONDS,
            jwtid: randomUUID(),
        });
    }

    /** Verifies and consumes the ticket (replay is rejected on this instance). */
    consume(ticket: string): { userId: string; familyId: string } {
        try {
            const payload = verify(ticket, this.secret, {
                algorithms: ["HS256"],
                issuer: ISSUER,
                audience: AUDIENCE,
            });
            const uuid = z.string().uuid();
            if (
                typeof payload === "string" ||
                !uuid.safeParse(payload.sub).success ||
                !uuid.safeParse(payload.sid).success ||
                typeof payload.jti !== "string" ||
                typeof payload.exp !== "number"
            )
                throw new Error("claims");
            const now = Date.now();
            for (const [id, exp] of this.used) if (exp <= now) this.used.delete(id);
            if (this.used.has(payload.jti)) throw new Error("replay");
            this.used.set(payload.jti, payload.exp * 1000);
            return { userId: payload.sub!, familyId: payload.sid as string };
        } catch {
            throw new UnauthorizedException("Invalid or expired chat ticket");
        }
    }
}
