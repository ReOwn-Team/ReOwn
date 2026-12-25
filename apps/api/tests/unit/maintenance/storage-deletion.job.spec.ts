import { describe, expect, it, jest } from "@jest/globals";
import { StorageDeletionJob } from "../../../src/maintenance/storage-deletion.job";
import type { PrismaService } from "../../../src/prisma/prisma.service";
import type { ProductStorageService } from "../../../src/storage/product-storage.service";

const now = new Date("2026-12-26T00:00:00Z");

function setup(rows: unknown[]) {
    const storageDeletion = {
        findMany: jest.fn(async (_args: unknown) => rows),
        update: jest.fn(async (_args: unknown) => ({})),
    };
    const remove = jest.fn(async (_key: string) => {});
    const job = new StorageDeletionJob(
        { storageDeletion } as unknown as PrismaService,
        { delete: remove } as unknown as ProductStorageService,
    );
    return { job, storageDeletion, remove };
}

describe("StorageDeletionJob", () => {
    it("deletes due objects and records it", async () => {
        const { job, storageDeletion, remove } = setup([
            { id: "1", objectKey: "r2:chat/a.webp", attempts: 0 },
        ]);
        await job.run(now);
        expect(storageDeletion.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { deletedAt: null, notBefore: { lte: now } },
            }),
        );
        expect(remove).toHaveBeenCalledWith("r2:chat/a.webp");
        expect(storageDeletion.update).toHaveBeenCalledWith({
            where: { id: "1" },
            data: { deletedAt: now, lastError: null },
        });
    });

    it("backs off after a failure and continues with the next object", async () => {
        const { job, storageDeletion, remove } = setup([
            { id: "1", objectKey: "r2:chat/a.webp", attempts: 2 },
            { id: "2", objectKey: "r2:chat/b.webp", attempts: 0 },
        ]);
        remove.mockRejectedValueOnce(new Error("r2:chat/a.webp unreachable"));
        await job.run(now);
        expect(storageDeletion.update).toHaveBeenNthCalledWith(1, {
            where: { id: "1" },
            data: {
                attempts: 3,
                notBefore: new Date(now.getTime() + 8 * 60_000),
                lastError: "Error",
            },
        });
        expect(storageDeletion.update).toHaveBeenNthCalledWith(2, {
            where: { id: "2" },
            data: { deletedAt: now, lastError: null },
        });
    });

    it("never waits more than a day between attempts", async () => {
        const { job, storageDeletion, remove } = setup([
            { id: "1", objectKey: "r2:chat/a.webp", attempts: 500 },
        ]);
        remove.mockRejectedValueOnce(new Error("x"));
        await job.run(now);
        expect(storageDeletion.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    notBefore: new Date(now.getTime() + 24 * 60 * 60_000),
                }),
            }),
        );
    });
});
