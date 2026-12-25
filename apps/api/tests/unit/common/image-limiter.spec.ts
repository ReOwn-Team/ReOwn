import { ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it } from "@jest/globals";
import {
    ImageLimiter,
    readImageConcurrency,
} from "../../../src/common/image-limiter";

describe("ImageLimiter", () => {
    it("runs up to the limit, queues up to the bound, then answers 503", async () => {
        const limiter = new ImageLimiter(2, 1);
        const release: Array<() => void> = [];
        const started: number[] = [];
        const task = (n: number) => () =>
            new Promise<number>((resolve) => {
                started.push(n);
                release.push(() => resolve(n));
            });
        const accepted = [1, 2, 3].map((n) => limiter.run(task(n)));
        await expect(limiter.run(task(4))).rejects.toThrow(
            ServiceUnavailableException,
        );
        expect(started).toEqual([1, 2]);
        release[0]();
        await new Promise((resolve) => setImmediate(resolve));
        expect(started).toEqual([1, 2, 3]);
        release[1]();
        release[2]();
        await expect(Promise.all(accepted)).resolves.toEqual([1, 2, 3]);
    });

    it("frees the slot when a task fails", async () => {
        const limiter = new ImageLimiter(1, 0);
        await expect(
            limiter.run(async () => {
                throw new Error("bad image");
            }),
        ).rejects.toThrow("bad image");
        await expect(limiter.run(async () => "ok")).resolves.toBe("ok");
    });

    it("reads IMAGE_CONCURRENCY and ignores invalid values", () => {
        expect(readImageConcurrency("4")).toBe(4);
        for (const raw of [undefined, "", "0", "-1", "1.5", "many"])
            expect(readImageConcurrency(raw)).toBe(2);
    });
});
