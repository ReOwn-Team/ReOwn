import { describe, expect, it, jest } from "@jest/globals";
import type { RedisService } from "../../../src/redis/redis.service";
import { SessionEventsService } from "../../../src/redis/session-events.service";

/** Minimal in-process pub/sub shared by several service instances. */
function bus() {
    const handlers: Array<(raw: string) => void> = [];
    const redis = {
        enabled: true,
        subscribe: async (_channel: string, handler: (raw: string) => void) => {
            handlers.push(handler);
            return async () => {};
        },
        publish: async (_channel: string, raw: string) => {
            for (const handler of handlers) handler(raw);
        },
    } as unknown as RedisService;
    return { redis, send: (raw: string) => handlers.forEach((h) => h(raw)) };
}

describe("SessionEventsService", () => {
    it("delivers once on every instance", async () => {
        const { redis } = bus();
        const a = new SessionEventsService(redis);
        const b = new SessionEventsService(redis);
        await a.onModuleInit();
        await b.onModuleInit();
        const onA = jest.fn();
        const onB = jest.fn();
        a.subscribe(onA);
        b.subscribe(onB);
        a.publish({ userId: "u1", familyId: "f1" });
        expect(onA).toHaveBeenCalledTimes(1);
        expect(onB).toHaveBeenCalledTimes(1);
        expect(onB).toHaveBeenCalledWith({ userId: "u1", familyId: "f1" });
    });

    it("works without Redis and never fails the publisher", () => {
        const events = new SessionEventsService({
            enabled: false,
        } as RedisService);
        const listener = jest.fn();
        events.subscribe(() => {
            throw new Error("listener");
        });
        const stop = events.subscribe(listener);
        events.publish({ userId: "u1" });
        stop();
        events.publish({ userId: "u1" });
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("ignores malformed messages", async () => {
        const { redis, send } = bus();
        const events = new SessionEventsService(redis);
        await events.onModuleInit();
        const listener = jest.fn();
        events.subscribe(listener);
        send("not json");
        send(JSON.stringify({ event: { userId: 1 } }));
        send(JSON.stringify({ event: { userId: "u", familyId: 2 } }));
        expect(listener).not.toHaveBeenCalled();
    });
});
