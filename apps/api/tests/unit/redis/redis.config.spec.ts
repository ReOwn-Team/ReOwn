import { redisPrefix, redisQueueConnection, redisUrl } from "../../../src/redis/redis.config";

describe("shared Redis configuration", () => {
    it.each(["tenant", "tenant:"])("normalizes namespace %s", prefix => {
        expect(redisPrefix(prefix)).toBe("tenant:");
    });
    it.each(["", "invalid/prefix", "bad prefix"])("rejects namespace %s", prefix => {
        expect(() => redisPrefix(prefix)).toThrow("REDIS_KEY_PREFIX");
    });
    it.each(["http://user:secret@host", "redis://user:%ZZ@host", "redis://host/-1", "redis://host/1?unexpected=1", "redis://host/#fragment"])("sanitizes configuration errors", value => {
        expect(() => redisUrl(value)).toThrow(/^REDIS_URL must be a valid redis:\/\/ or rediss:\/\/ URL with valid encoded credentials$/);
    });
    it("preserves TLS, database and encoded credentials", () => {
        expect(redisQueueConnection(redisUrl(" rediss://user%40name:pass%3Aword@localhost:6380/2 ")!)).toEqual({
            host: "localhost", port: 6380, username: "user@name", password: "pass:word", db: 2, tls: {}, connectTimeout: 3000,
        });
        expect(redisQueueConnection(redisUrl("redis://[::1]")!).host).toBe("::1");
        expect(redisUrl(" ")).toBeUndefined();
    });
});
