import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { ProductInspectionWorker } from "../../../src/inspection/product-inspection.worker";
import type { ProductInspectionProvider } from "../../../src/inspection/inspection-report";
import type { PrismaService } from "../../../src/prisma/prisma.service";
import type { ProductStorageService } from "../../../src/storage/product-storage.service";

jest.mock("bullmq", () => ({
    Queue: jest.fn().mockImplementation(() => ({ on: jest.fn(), close: jest.fn() })),
    Worker: jest.fn().mockImplementation(() => ({ on: jest.fn(), close: jest.fn() })),
}));

jest.mock("ioredis", () => ({ __esModule: true, default: jest.fn().mockImplementation(() => ({ status: "ready", on: jest.fn(), disconnect: jest.fn() })) }));

describe("product inspection worker Redis configuration", () => {
    const env = { ...process.env };
    let worker: ProductInspectionWorker;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.NODE_ENV = "test";
        process.env.INSPECTION_WORKER_ENABLED = "true";
        process.env.REDIS_KEY_PREFIX = "test:";
        worker = new ProductInspectionWorker(
            {} as PrismaService,
            {} as ProductStorageService,
            {} as ProductInspectionProvider,
        );
        jest.spyOn(worker, "purge").mockResolvedValue();
        jest.spyOn(worker, "reconcile").mockResolvedValue();
    });

    afterEach(async () => {
        await worker.onModuleDestroy();
        jest.restoreAllMocks();
        process.env = { ...env };
    });

    it.each([
        "not-a-url-secret",
        "http://user:secret@example.com",
        "redis://user:%ZZ@localhost:6379",
        "redis://%E0%A4%A:secret@localhost:6379",
    ])("fails fast without exposing an invalid Redis URL: %s", (url) => {
        process.env.REDIS_URL = url;
        try {
            worker.onModuleInit();
            throw new Error("Expected invalid Redis configuration to fail");
        } catch (error) {
            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toBe(
                "REDIS_URL must be a valid redis:// or rediss:// URL with valid encoded credentials",
            );
            expect((error as Error).cause).toBeUndefined();
        }
        expect(Queue).not.toHaveBeenCalled();
        expect(Worker).not.toHaveBeenCalled();
        expect(worker.purge).not.toHaveBeenCalled();
    });

    it.each([
        ["redis://user%40name:pass%3Aword@localhost:6380/2", undefined],
        ["rediss://user%40name:pass%3Aword@localhost:6380/2", {}],
    ])("constructs the worker for %s", (url, tls) => {
        process.env.REDIS_URL = url;
        worker.onModuleInit();
        const connection = {
            host: "localhost",
            port: 6380,
            username: "user@name",
            password: "pass:word",
            db: 2,
            ...(tls ? { tls } : {}),
            connectTimeout: 3000,
            maxRetriesPerRequest: null,
        };
        expect(Redis).toHaveBeenCalledWith({
            ...connection,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            commandTimeout: 2000,
            retryStrategy: expect.any(Function),
        });
        expect(Queue).toHaveBeenCalledWith("product-inspection", {
            connection: expect.objectContaining({ disconnect: expect.any(Function) }),
            prefix: "test:inspection",
        });
        expect(Worker).toHaveBeenCalledWith(
            "product-inspection",
            expect.any(Function),
            { connection, prefix: "test:inspection", concurrency: 1 },
        );
        expect(worker.purge).toHaveBeenCalledTimes(1);
        expect(worker.reconcile).toHaveBeenCalledTimes(1);
    });

    it.each(["test", "test:"])("normalizes the worker namespace %s", prefix => {
        process.env.REDIS_URL = "redis://localhost";
        process.env.REDIS_KEY_PREFIX = prefix;
        worker.onModuleInit();
        expect(Queue).toHaveBeenCalledWith("product-inspection", expect.objectContaining({ prefix: "test:inspection" }));
    });

    it("preserves defaults when credentials and port are absent", () => {
        process.env.REDIS_URL = "redis://localhost";
        worker.onModuleInit();
        expect(Redis).toHaveBeenCalledWith(expect.objectContaining({
            host: "localhost", port: 6379, username: undefined, password: undefined, db: 0,
            connectTimeout: 3000, maxRetriesPerRequest: 1, enableOfflineQueue: false,
        }));
        expect(Queue).toHaveBeenCalledWith("product-inspection", expect.objectContaining({ prefix: "test:inspection" }));
        expect(Worker).toHaveBeenCalledWith("product-inspection", expect.any(Function), expect.objectContaining({ connection: expect.objectContaining({ maxRetriesPerRequest: null }) }));
        const producer = (Redis as unknown as jest.Mock).mock.results[0].value;
        void worker.onModuleDestroy();
        expect(producer.disconnect).toHaveBeenCalledTimes(1);
    });

    it("does not validate Redis when the worker is disabled", () => {
        process.env.INSPECTION_WORKER_ENABLED = "false";
        process.env.REDIS_URL = "invalid";
        expect(() => worker.onModuleInit()).not.toThrow();
        expect(Queue).not.toHaveBeenCalled();
        expect(worker.purge).not.toHaveBeenCalled();
    });

    it("keeps cleanup active when Redis is not configured", () => {
        delete process.env.REDIS_URL;
        worker.onModuleInit();
        expect(worker.purge).toHaveBeenCalledTimes(1);
        expect(Queue).not.toHaveBeenCalled();
        expect(Worker).not.toHaveBeenCalled();
    });
});
