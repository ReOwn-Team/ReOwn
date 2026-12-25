import { OtpStore, type OtpRecord } from "../../../src/otp/otp.store";
import type { RedisService } from "../../../src/redis/redis.service";

// Models only the cooldown and quota keys of the reserve script.
function fakeRedis() {
    const cooldowns = new Set<string>();
    const sends = new Map<string, number>();
    const redis = {
        prefix: "t:",
        async atomic(_script: string, [, cooldown, limit]: string[]) {
            if (cooldowns.has(cooldown)) return 60;
            if ((sends.get(limit) ?? 0) >= 5) return 3600;
            sends.set(limit, (sends.get(limit) ?? 0) + 1);
            cooldowns.add(cooldown);
            return 0;
        },
    };
    return { redis: redis as unknown as RedisService, cooldowns };
}

const record = (purpose: OtpRecord["purpose"]) =>
    ({ purpose, recipientKey: "recipient" }) as OtpRecord;

describe("OtpStore send quota", () => {
    it("keeps a separate cooldown and hourly quota for each purpose", async () => {
        const { redis, cooldowns } = fakeRedis();
        const store = new OtpStore(redis);
        for (let i = 0; i < 5; i++) {
            cooldowns.clear();
            await store.reserve(`id-${i}`, record("password_reset"));
        }
        cooldowns.clear();
        await expect(
            store.reserve("again", record("password_reset")),
        ).rejects.toMatchObject({ status: 429 });
        await expect(
            store.reserve("login", record("login")),
        ).resolves.toBeUndefined();
        await expect(
            store.reserve("login-again", record("login")),
        ).rejects.toMatchObject({ status: 429 });
        await expect(
            store.reserve("signup", record("register")),
        ).resolves.toBeUndefined();
    });
});
