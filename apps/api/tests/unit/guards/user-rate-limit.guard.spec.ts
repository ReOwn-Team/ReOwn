import { ExecutionContext, HttpException, Module } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { describe, expect, it, jest } from "@jest/globals";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../../../src/guards/user-rate-limit.guard";
import { RedisModule } from "../../../src/redis/redis.module";
import { RedisService } from "../../../src/redis/redis.service";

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

/** Stands in for Redis: one counter per key, shared by every guard using it. */
function sharedRedis() {
    const counts = new Map<string, number>();
    const atomic = jest.fn(async (_script: string, keys: string[], _args: string[]) => {
        const count = (counts.get(keys[0]) ?? 0) + 1;
        counts.set(keys[0], count);
        return [count, 30_000];
    });
    return {
        atomic,
        service: {
            enabled: true,
            prefix: "test:",
            atomic,
        } as unknown as RedisService,
    };
}

const user = { user: { id: "u1" } };

describe("UserRateLimitGuard with Redis", () => {
    it("shares the count between API instances", async () => {
        const { service, atomic } = sharedRedis();
        const first = new UserRateLimitGuard(new Reflector(), service);
        const second = new UserRateLimitGuard(new Reflector(), service);
        await expect(first.canActivate(ctx("byUser", user))).resolves.toBe(true);
        await expect(second.canActivate(ctx("byUser", user))).rejects.toThrow(
            HttpException,
        );
        expect(atomic).toHaveBeenCalledWith(
            expect.any(String),
            ["test:rate-limit:user:t-user:u1"],
            ["60000"],
        );
    });

    it("keeps limiting in process when Redis fails", async () => {
        const { service, atomic } = sharedRedis();
        atomic.mockRejectedValue(new Error("down"));
        const guard = new UserRateLimitGuard(new Reflector(), service);
        await expect(guard.canActivate(ctx("byUser", user))).resolves.toBe(true);
        await expect(guard.canActivate(ctx("byUser", user))).rejects.toThrow(
            HttpException,
        );
    });

    it("gets Redis in feature modules that do not import RedisModule", async () => {
        @Module({ providers: [UserRateLimitGuard] })
        class Feature {}
        const module = await Test.createTestingModule({
            imports: [RedisModule, Feature],
        }).compile();
        const guard = module.select(Feature).get(UserRateLimitGuard);
        expect((guard as unknown as { redis?: unknown }).redis).toBeInstanceOf(
            RedisService,
        );
        await module.close();
    });
});
