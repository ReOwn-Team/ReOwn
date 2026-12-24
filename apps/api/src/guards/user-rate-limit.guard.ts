import {
    CanActivate,
    ExecutionContext,
    HttpException,
    HttpStatus,
    Injectable,
    Logger,
    Optional,
    SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { authRateLimitKey } from "../middlewares/auth-rate-limit.middleware";
import type { UserProfile } from "../models/user.model";
import { RedisService } from "../redis/redis.service";

export interface UserRateLimitOptions {
    /** Bucket name; routes sharing a name share the counter. */
    bucket: string;
    limit: number;
    windowMs: number;
    /** Count per authenticated user (default) or per client IP for public routes. */
    by?: "user" | "ip";
}

const KEY = "user-rate-limit";

// Counts one hit and returns [count, milliseconds left in the window].
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

/** Per-user fixed-window limit. Use after AccessTokenGuard. */
export const UserRateLimit = (options: UserRateLimitOptions) =>
    SetMetadata(KEY, options);

/**
 * Counters are shared through Redis when it is configured; without Redis, or
 * while it is unreachable, they are per API process (N instances then allow N
 * times as many requests). Keyed by authenticated user id, not IP, so the BFF's
 * shared address cannot throttle unrelated users.
 */
@Injectable()
export class UserRateLimitGuard implements CanActivate {
    private readonly windows = new Map<
        string,
        { count: number; resetAt: number }
    >();
    private lastPrune = 0;
    private lastWarning = 0;
    private readonly logger = new Logger(UserRateLimitGuard.name);

    constructor(
        private readonly reflector: Reflector,
        @Optional() private readonly redis?: RedisService,
    ) {}

    /** Synchronous without Redis, a promise when the counter is shared. */
    canActivate(context: ExecutionContext): boolean | Promise<boolean> {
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
        const key = `${options.bucket}:${userId}`;
        return this.redis?.enabled
            ? this.hitShared(context, key, options)
            : this.hitLocal(context, key, options);
    }

    private async hitShared(
        context: ExecutionContext,
        key: string,
        options: UserRateLimitOptions,
    ): Promise<boolean> {
        let count: number;
        let ttl: number;
        try {
            const reply = (await this.redis!.atomic(
                HIT_SCRIPT,
                [`${this.redis!.prefix}rate-limit:user:${key}`],
                [String(options.windowMs)],
            )) as [number, number];
            count = Number(reply[0]);
            ttl = Number(reply[1]);
        } catch {
            if (Date.now() - this.lastWarning > 60_000) {
                this.lastWarning = Date.now();
                this.logger.warn(
                    "Shared rate limit unavailable; counting in this process",
                );
            }
            return this.hitLocal(context, key, options);
        }
        if (count > options.limit) this.reject(context, ttl);
        return true;
    }

    private hitLocal(
        context: ExecutionContext,
        key: string,
        options: UserRateLimitOptions,
    ): boolean {
        const now = Date.now();
        this.prune(now);
        const current = this.windows.get(key);
        if (!current || current.resetAt <= now) {
            this.windows.set(key, {
                count: 1,
                resetAt: now + options.windowMs,
            });
            return true;
        }
        if (current.count >= options.limit)
            this.reject(context, current.resetAt - now);
        current.count += 1;
        return true;
    }

    private reject(context: ExecutionContext, remainingMs: number): never {
        const response = context
            .switchToHttp()
            .getResponse<{ setHeader?: (n: string, v: string) => void }>();
        response.setHeader?.(
            "Retry-After",
            String(Math.max(1, Math.ceil(remainingMs / 1000))),
        );
        throw new HttpException(
            "Too many requests; try again later",
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }

    private prune(now: number): void {
        if (now - this.lastPrune < 60_000) return;
        this.lastPrune = now;
        for (const [key, value] of this.windows)
            if (value.resetAt <= now) this.windows.delete(key);
    }
}
