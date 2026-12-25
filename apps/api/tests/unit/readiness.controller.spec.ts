import { ReadinessController } from "../../src/readiness.controller";
import type { PrismaService } from "../../src/prisma/prisma.service";
import type { RedisService } from "../../src/redis/redis.service";

describe("dependency readiness", () => {
    it("reports both dependencies without exposing configuration", async () => {
        const check = new ReadinessController({ $queryRaw: async () => [{ one: 1 }] } as unknown as PrismaService, { ping: async () => true } as RedisService);
        expect(await check.check()).toEqual({ status: "ready", dependencies: { database: "up", redis: "up" } });
    });
    it.each([[false, true], [true, false], [false, false]])("reports sanitized dependency failures DB=%s Redis=%s", async (database, redis) => {
        const check = new ReadinessController({ $queryRaw: async () => { if (!database) throw new Error("postgres://secret"); return []; } } as unknown as PrismaService, { ping: async () => { if (!redis) throw new Error("redis://secret"); return true; } } as RedisService);
        try { await check.check(); throw new Error("Expected 503"); } catch (error) {
            const failure = error as { getStatus(): number; getResponse(): unknown };
            expect(failure.getStatus()).toBe(503);
            expect(failure.getResponse()).toEqual({ status: "not_ready", dependencies: { database: database ? "up" : "down", redis: redis ? "up" : "down" } });
        }
    });
    it("does not advertise auth readiness without Redis", async () => {
        const check = new ReadinessController({ $queryRaw: async () => [] } as unknown as PrismaService, { ping: async () => false } as RedisService);
        await expect(check.check()).rejects.toMatchObject({ status: 503 });
    });
});
