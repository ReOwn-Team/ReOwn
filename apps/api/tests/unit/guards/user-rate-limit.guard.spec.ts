import { ExecutionContext, HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "@jest/globals";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../../../src/guards/user-rate-limit.guard";

class Handler {
    @UserRateLimit({ bucket: "t-ip", limit: 2, windowMs: 60_000, by: "ip" })
    byIp() {}
    @UserRateLimit({ bucket: "t-user", limit: 1, windowMs: 60_000 })
    byUser() {}
}

function ctx(method: keyof Handler, req: Record<string, unknown>) {
    return {
        getHandler: () => Handler.prototype[method],
        getClass: () => Handler,
        switchToHttp: () => ({
            getRequest: () => req,
            getResponse: () => ({ setHeader() {} }),
        }),
    } as unknown as ExecutionContext;
}

describe("UserRateLimitGuard", () => {
    it("limits anonymous callers by IP when by=ip", () => {
        const guard = new UserRateLimitGuard(new Reflector());
        const req = { ip: "1.2.3.4", get: () => undefined };
        expect(guard.canActivate(ctx("byIp", req))).toBe(true);
        expect(guard.canActivate(ctx("byIp", req))).toBe(true);
        expect(() => guard.canActivate(ctx("byIp", req))).toThrow(HttpException);
        expect(guard.canActivate(ctx("byIp", { ip: "5.6.7.8", get: () => undefined }))).toBe(true);
    });

    it("fails closed for user buckets without a user", () => {
        const guard = new UserRateLimitGuard(new Reflector());
        expect(() => guard.canActivate(ctx("byUser", { ip: "1.1.1.1" }))).toThrow(
            HttpException,
        );
    });
});
