require("reflect-metadata");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { createClient } = require("redis");
const { RedisService } = require("../../dist/redis/redis.service");
const { PasswordResetStore } = require("../../dist/otp/password-reset.store");
const prefix = `reown:test:reset:${randomBytes(12).toString("hex")}:`;
process.env.REDIS_KEY_PREFIX = prefix;
const redis = createClient({
    url: process.env.TEST_REDIS_URL || "redis://127.0.0.1:6379",
    socket: { reconnectStrategy: false },
});
redis.on("error", () => {});
const rec = (version = "v1") => ({
    version,
    digest: "digest",
    userId: "user",
    fingerprint: "hash",
    ready: false,
});
async function rejected(action, status) {
    await assert.rejects(action, (e) => e.getStatus?.() === status);
}
(async () => {
    try {
        await redis.connect();
        const store = new PasswordResetStore(new RedisService(redis));
        await store.reserve("a", rec());
        for (let i = 0; i < 6; i++)
            await rejected(() => store.consume("a", "wrong"), 401);
        assert.equal(
            JSON.parse(
                await redis.get(prefix + "otp:password-reset:a:challenge"),
            ).attempts,
            undefined,
        );
        assert.equal(await store.activate("a", "wrong"), false);
        assert.equal(await store.activate("a", "v1"), true);
        const results = await Promise.allSettled(
            Array.from({ length: 10 }, () => store.consume("a", "digest")),
        );
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        for (let i = 0; i < 10; i++)
            await rejected(() => store.consume("missing", "wrong"), 401);
        assert.deepEqual(
            await redis.keys(prefix + "otp:password-reset:missing:*"),
            [],
        );
        await store.reserve("b", rec());
        await store.activate("b", "v1");
        const ttl = await redis.ttl(prefix + "otp:password-reset:b:challenge");
        for (let i = 0; i < 4; i++)
            await rejected(() => store.consume("b", "wrong"), 401);
        assert.equal(
            JSON.parse(
                await redis.get(prefix + "otp:password-reset:b:challenge"),
            ).attempts,
            4,
        );
        assert.ok(
            (await redis.ttl(prefix + "otp:password-reset:b:challenge")) <= ttl,
        );
        await rejected(() => store.consume("b", "wrong"), 401);
        await rejected(() => store.consume("b", "digest"), 401);
        assert.equal(
            await redis.exists(prefix + "otp:password-reset:b:lock"),
            0,
        );
        await redis.del(prefix + "otp:password-reset:b:cooldown");
        await store.reserve("b", rec("replacement"));
        await store.activate("b", "replacement");
        for (let i = 0; i < 4; i++)
            await rejected(() => store.consume("b", "wrong"), 401);
        await store.consume("b", "digest");
        await store.reserve("c", rec());
        await Promise.all(
            Array.from({ length: 10 }, () =>
                rejected(() => store.reserve("c", rec()), 429),
            ),
        );
        await redis.pExpire(prefix + "otp:password-reset:c:cooldown", 500);
        await rejected(() => store.reserve("c", rec()), 429);
        assert.equal(
            await redis.get(prefix + "otp:password-reset:c:requests"),
            "1",
        );
        assert.equal(
            await redis.exists(prefix + "otp:password-reset:c:lock"),
            0,
        );
        for (let i = 0; i < 4; i++) {
            await redis.del(prefix + "otp:password-reset:c:cooldown");
            await store.reserve("c", rec());
        }
        assert.equal(
            await redis.get(prefix + "otp:password-reset:c:requests"),
            "5",
        );
        await redis.del(prefix + "otp:password-reset:c:cooldown");
        await rejected(() => store.reserve("c", rec()), 429);
        assert.ok(
            (await redis.ttl(prefix + "otp:password-reset:c:lock")) > 21590,
        );
        assert.equal(
            await redis.exists(prefix + "otp:password-reset:c:challenge"),
            0,
        );
        await store.reserve("d", rec());
        await store.activate("d", "v1");
        await redis.pExpire(prefix + "otp:password-reset:d:challenge", 1);
        await new Promise((r) => setTimeout(r, 20));
        await rejected(() => store.consume("d", "digest"), 401);
        await store.reserve("e", rec("old"));
        await redis.del(prefix + "otp:password-reset:e:cooldown");
        await store.reserve("e", rec("new"));
        await store.discard("e", "old");
        assert.equal(await store.activate("e", "old"), false);
        assert.equal(await store.activate("e", "new"), true);
        await store.consume("e", "digest");
        assert.equal(await redis.exists(prefix + "otp:challenge:a"), 0);
        console.log(
            "PASS password reset Redis: absent and pending challenges, per-challenge attempts, cooldown, quotas, expiry, replay and six-hour send lock",
        );
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    } finally {
        if (redis.isReady) {
            const keys = await redis.keys(prefix + "*");
            if (keys.length) await redis.del(keys);
            await redis.quit();
        }
    }
})();
