import {
    CanActivate,
    ExecutionContext,
    HttpException,
    HttpStatus,
    Injectable,
    SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { authRateLimitKey } from "../middlewares/auth-rate-limit.middleware";
import type { UserProfile } from "../models/user.model";

export interface UserRateLimitOptions {
    /** Bucket name; routes sharing a name share the counter. */
    bucket: string;
    limit: number;
    windowMs: number;
    /** Count per authenticated user (default) or per client IP for public routes. */
    by?: "user" | "ip";
}

const KEY = "user-rate-limit";

/** Per-user fixed-window limit. Use after AccessTokenGuard. */
export const UserRateLimit = (options: UserRateLimitOptions) =>
    SetMetadata(KEY, options);

/**
 * In-memory counters: the limit is per API process (N instances allow N times
 * as many requests). Keyed by authenticated user id, not IP, so the BFF's
 * shared address cannot throttle unrelated users.
 */
@Injectable()
export class UserRateLimitGuard implements CanActivate {
    private readonly windows = new Map<
        string,
        { count: number; resetAt: number }
    >();
    private lastPrune = 0;

    constructor(private readonly reflector: Reflector) {}

    canActivate(context: ExecutionContext): boolean {
        const options = this.reflector.getAllAndOverride<
            UserRateLimitOptions | undefined
        >(KEY, [context.getHandler(), context.getClass()]);
        if (!options) return true;
        const request = context
            .switchToHttp()
            .getRequest<{ user?: UserProfile; ip?: string }>();
        const userId =
            options.by === "ip"
                ? authRateLimitKey(request as unknown as Request)
                : request.user?.id;
        // Without a user (guard misordered) fail closed rather than skip limiting.
        if (!userId)
            throw new HttpException(
                "Authentication is required",
                HttpStatus.UNAUTHORIZED,
            );
        const now = Date.now();
        this.prune(now);
        const key = `${options.bucket}:${userId}`;
        const current = this.windows.get(key);
        if (!current || current.resetAt <= now) {
            this.windows.set(key, {
                count: 1,
                resetAt: now + options.windowMs,
            });
            return true;
        }
        if (current.count >= options.limit) {
            const response = context
                .switchToHttp()
                .getResponse<{ setHeader?: (n: string, v: string) => void }>();
            response.setHeader?.(
                "Retry-After",
                String(Math.max(1, Math.ceil((current.resetAt - now) / 1000))),
            );
            throw new HttpException(
                "Too many requests; try again later",
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }
        current.count += 1;
        return true;
    }

    private prune(now: number): void {
        if (now - this.lastPrune < 60_000) return;
        this.lastPrune = now;
        for (const [key, value] of this.windows)
            if (value.resetAt <= now) this.windows.delete(key);
    }
}
