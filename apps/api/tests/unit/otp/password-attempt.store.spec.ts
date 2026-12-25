import { describe, expect, it } from "@jest/globals";
import { PasswordAttemptStore } from "../../../src/otp/password-attempt.store";

/** In-memory stand-in: each script call runs to completion, as in Redis. */
function setup() {
    const counts = new Map<string, number>();
    const redis = {
        prefix: "t:",
        atomic: async (script: string, [key]: string[], args: string[]) => {
            const n = counts.get(key) ?? 0;
            if (script.includes("INCR")) {
                if (n >= Number(args[0])) return 600;
                counts.set(key, n + 1);
                return 0;
            }
            if (script.includes("DECR")) {
                if (n > 0) counts.set(key, n - 1);
                return 0;
            }
            counts.delete(key);
            return 1;
        },
    };
    return new PasswordAttemptStore(redis as never);
}

const settled = async (store: PasswordAttemptStore, times: number) =>
    (
        await Promise.allSettled(
            Array.from({ length: times }, () => store.reserve("u1")),
        )
    ).filter((r) => r.status === "fulfilled").length;

describe("PasswordAttemptStore", () => {
    it("admits no more than five parallel checks", async () => {
        const store = setup();
        expect(await settled(store, 20)).toBe(5);
        await expect(store.reserve("u1")).rejects.toMatchObject({ status: 429 });
    });
    it("frees one slot on release and all of them on success", async () => {
        const store = setup();
        await settled(store, 5);
        await store.release("u1");
        expect(await settled(store, 3)).toBe(1);
        await store.clear("u1");
        expect(await settled(store, 9)).toBe(5);
    });
});
