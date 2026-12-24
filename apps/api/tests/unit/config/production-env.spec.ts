import { describe, expect, it, jest } from "@jest/globals";
import { checkProductionEnv } from "../../../src/config/production-env";

const complete = {
    NODE_ENV: "production",
    BFF_SHARED_SECRET: "x".repeat(32),
    TRUST_PROXY: "1",
    REDIS_URL: "redis://cache:6379",
};
const run = (env: Record<string, string | undefined>) => {
    const warn = jest.fn<(message: string) => void>();
    checkProductionEnv(env as NodeJS.ProcessEnv, warn);
    return warn;
};

describe("checkProductionEnv", () => {
    it("is silent outside production", () => {
        expect(run({ NODE_ENV: "development" })).not.toHaveBeenCalled();
    });

    it("accepts a complete production configuration", () => {
        expect(run(complete)).not.toHaveBeenCalled();
    });

    it.each([undefined, "", "too-short"])(
        "refuses to start with BFF_SHARED_SECRET=%p",
        (secret) => {
            expect(() =>
                run({ ...complete, BFF_SHARED_SECRET: secret }),
            ).toThrow("BFF_SHARED_SECRET");
        },
    );

    it("starts with a warning when the shared limit is explicitly allowed", () => {
        const warn = run({
            ...complete,
            BFF_SHARED_SECRET: undefined,
            ALLOW_SHARED_RATE_LIMIT: "true",
        });
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("warns about a missing TRUST_PROXY and REDIS_URL", () => {
        const warn = run({
            ...complete,
            TRUST_PROXY: undefined,
            REDIS_URL: " ",
        });
        expect(warn.mock.calls.map(([message]) => message)).toEqual([
            expect.stringContaining("TRUST_PROXY"),
            expect.stringContaining("REDIS_URL"),
        ]);
    });
});
