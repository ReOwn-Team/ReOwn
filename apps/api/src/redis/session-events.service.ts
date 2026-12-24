import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { RedisService } from "./redis.service";

/**
 * Sessions of a user that just ended. With `familyId` only that session family
 * ended; with `keepFamilyId` every family except that one; with neither, all.
 */
export interface SessionEvent {
    userId: string;
    familyId?: string;
    keepFamilyId?: string;
}

type Listener = (event: SessionEvent) => void;
const CHANNEL = "session:events";

/**
 * Fan-out of session revocations, locally and (with Redis) to other API
 * instances. Publish after the database transaction commits. Publishing never
 * fails the caller.
 */
@Injectable()
export class SessionEventsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(SessionEventsService.name);
    private readonly instanceId = randomUUID();
    private readonly listeners = new Set<Listener>();
    private dispose?: () => Promise<void>;

    constructor(private readonly redis: RedisService) {}

    async onModuleInit() {
        if (!this.redis.enabled) return;
        try {
            this.dispose = await this.redis.subscribe(CHANNEL, (raw) =>
                this.fromRedis(raw),
            );
        } catch {
            this.logger.warn(
                "Session pub/sub unavailable; events are limited to this instance",
            );
        }
    }

    async onModuleDestroy() {
        await this.dispose?.();
    }

    /** Returns an unsubscribe function. */
    subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    publish(event: SessionEvent): void {
        this.deliver(event);
        if (this.redis.enabled)
            void this.redis
                .publish(
                    CHANNEL,
                    JSON.stringify({ from: this.instanceId, event }),
                )
                .catch(() =>
                    this.logger.warn("Session event publish failed"),
                );
    }

    private fromRedis(raw: string) {
        try {
            const parsed = JSON.parse(raw) as {
                from?: string;
                event?: SessionEvent;
            };
            if (parsed.from === this.instanceId || !parsed.event) return;
            const { userId, familyId, keepFamilyId } = parsed.event;
            const optional = (value: unknown) =>
                value === undefined || typeof value === "string";
            if (
                typeof userId !== "string" ||
                !optional(familyId) ||
                !optional(keepFamilyId)
            )
                return;
            this.deliver({ userId, familyId, keepFamilyId });
        } catch {
            /* ignore malformed pub/sub payloads */
        }
    }

    private deliver(event: SessionEvent) {
        for (const listener of this.listeners) {
            try {
                listener(event);
            } catch {
                this.logger.warn("Session event listener failed");
            }
        }
    }
}
