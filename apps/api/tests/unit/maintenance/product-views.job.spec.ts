import { describe, expect, it, jest } from "@jest/globals";
import { ProductViewsJob } from "../../../src/maintenance/product-views.job";
import type { PrismaService } from "../../../src/prisma/prisma.service";

describe("ProductViewsJob", () => {
    it("drops view rows older than seven days only", async () => {
        const deleteMany = jest.fn(async (_args: unknown) => ({ count: 0 }));
        const job = new ProductViewsJob({
            productView: { deleteMany },
        } as unknown as PrismaService);
        await job.run(new Date("2026-12-26T12:00:00Z"));
        expect(deleteMany).toHaveBeenCalledWith({
            where: { day: { lt: new Date("2026-12-19T12:00:00Z") } },
        });
    });
});
