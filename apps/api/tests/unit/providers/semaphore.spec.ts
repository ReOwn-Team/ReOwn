import { describe, expect, it } from "@jest/globals";
import {
    readHashConcurrency,
    Semaphore,
} from "../../../src/providers/password.provider";

describe("Semaphore", () => {
    it("never runs more than the limit concurrently and drains the queue", async () => {
        const semaphore = new Semaphore(2);
        let active = 0;
        let peak = 0;
        let done = 0;
        const task = async () => {
            active++;
            peak = Math.max(peak, active);
            await new Promise((resolve) => setTimeout(resolve, 10));
            active--;
            done++;
        };
        await Promise.all(
            Array.from({ length: 7 }, () => semaphore.run(task)),
        );
        expect(peak).toBe(2);
        expect(done).toBe(7);
    });

    it("releases the slot when a task throws", async () => {
        const semaphore = new Semaphore(1);
        await expect(
            semaphore.run(async () => {
                throw new Error("boom");
            }),
        ).rejects.toThrow("boom");
        await expect(semaphore.run(async () => "ok")).resolves.toBe("ok");
    });
});

describe("readHashConcurrency", () => {
    it("reads a positive integer and falls back to the default otherwise", () => {
        expect(readHashConcurrency("4")).toBe(4);
        expect(readHashConcurrency(undefined)).toBe(2);
        expect(readHashConcurrency("")).toBe(2);
        expect(readHashConcurrency("0")).toBe(2);
        expect(readHashConcurrency("abc")).toBe(2);
        expect(readHashConcurrency("1.5")).toBe(2);
    });
});
