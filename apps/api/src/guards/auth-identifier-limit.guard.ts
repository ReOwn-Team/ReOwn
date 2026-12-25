import {
    CanActivate,
    ExecutionContext,
    Injectable,
    Optional,
} from "@nestjs/common";
import type { Request, RequestHandler, Response } from "express";
import { createAuthIdentifierRateLimit } from "../middlewares/auth-rate-limit.middleware";
import { RedisService } from "../redis/redis.service";

async function run(limiters: RequestHandler[], context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    for (const limiter of limiters)
        await new Promise<void>((resolve, reject) => {
            void limiter(request, response, (error?: unknown) =>
                error ? reject(error) : resolve(),
            );
        });
    return true;
}

/**
 * Sign-in and registration budget per email/phone. List it after
 * CookieCsrfGuard and HcaptchaGuard so only verified requests are counted.
 */
@Injectable()
export class AuthIdentifierLimitGuard implements CanActivate {
    private readonly limiters: RequestHandler[];

    constructor(@Optional() redis?: RedisService) {
        this.limiters = createAuthIdentifierRateLimit(undefined, (slot) =>
            redis?.createRateLimitStore(`identifier-${slot}`),
        );
    }

    canActivate(context: ExecutionContext) {
        return run(this.limiters, context);
    }
}

/** Same rule for password-reset requests, with its own smaller budget. */
@Injectable()
export class PasswordForgotLimitGuard implements CanActivate {
    private readonly limiters: RequestHandler[];

    constructor(@Optional() redis?: RedisService) {
        this.limiters = createAuthIdentifierRateLimit(5, (slot) =>
            redis?.createRateLimitStore(`password-identifier-${slot}`),
        );
    }

    canActivate(context: ExecutionContext) {
        return run(this.limiters, context);
    }
}
