import { ServiceUnavailableException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { describe, expect, it, jest } from "@jest/globals";
import { HealthController } from "../../src/health.controller";
import { PrismaService } from "../../src/prisma/prisma.service";

async function createController(queryRaw: jest.Mock<() => Promise<unknown>>) {
    const module = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [{ provide: PrismaService, useValue: { $queryRaw: queryRaw } }],
    }).compile();
    return module.get(HealthController);
}

describe("HealthController", () => {
    it("reports API status", async () => {
        const controller = await createController(jest.fn());
        expect(controller.check()).toEqual({ status: "ok" });
    });

    it("reports ready when the database ping succeeds", async () => {
        const queryRaw = jest.fn<() => Promise<unknown>>().mockResolvedValue([]);
        const controller = await createController(queryRaw);

        await expect(controller.ready()).resolves.toEqual({ status: "ok" });
        expect(queryRaw).toHaveBeenCalledTimes(1);
    });

    it("responds 503 when the database ping fails", async () => {
        const queryRaw = jest
            .fn<() => Promise<unknown>>()
            .mockRejectedValue(new Error("connection refused"));
        const controller = await createController(queryRaw);

        await expect(controller.ready()).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
    });
});
