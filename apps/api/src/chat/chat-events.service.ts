import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { RedisService } from "../redis/redis.service";

export type ChatEventType =
    | "message.created"
    | "message.read"
    | "conversation.blocked"
    | "conversation.unblocked";

export interface ChatEvent {
    type: ChatEventType;
    conversationId: string;
    /** Only these users may ever receive the event (the two conversation parties). */
    userIds: string[];
    data: Record<string, unknown>;
}

type Listener = (event: ChatEvent) => void;
const CHANNEL = "chat:events";

/**
 * Fan-out of chat events. Local listeners (the WebSocket gateway, and the
 * future notification module via `onMessageCreated`) get events synchronously;
 * when Redis is configured events are also published so other API instances can
 * deliver them to their own sockets. Publishing never fails the caller.
 */
@Injectable()
export class ChatEventsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ChatEventsService.name);
    private readonly instanceId = randomUUID();
    private readonly listeners = new Set<Listener>();
    private readonly messageHooks = new Set<Listener>();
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
                "Chat pub/sub unavailable; realtime is limited to this instance",
            );
        }
    }

    async onModuleDestroy() {
        await this.dispose?.();
    }

    /** Subscribe to every event delivered on this instance. Returns an unsubscribe function. */
    subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Hook point for in-app/push notifications (later work). Called once per
     * message, on the instance that created it.
     */
    onMessageCreated(listener: Listener): () => void {
        this.messageHooks.add(listener);
        return () => this.messageHooks.delete(listener);
    }

    publish(event: ChatEvent): void {
        this.deliver(event);
        if (event.type === "message.created")
            for (const hook of this.messageHooks) this.safe(hook, event);
        if (this.redis.enabled)
            void this.redis
                .publish(CHANNEL, JSON.stringify({ from: this.instanceId, event }))
                .catch(() => this.logger.warn("Chat event publish failed"));
    }

    private fromRedis(raw: string) {
        try {
            const parsed = JSON.parse(raw) as { from?: string; event?: ChatEvent };
            if (parsed.from === this.instanceId || !parsed.event) return;
            const { type, conversationId, userIds, data } = parsed.event;
            if (
                typeof type !== "string" ||
                typeof conversationId !== "string" ||
                !Array.isArray(userIds) ||
                userIds.some((id) => typeof id !== "string")
            )
                return;
            this.deliver({ type, conversationId, userIds, data: data ?? {} });
        } catch {
            /* ignore malformed pub/sub payloads */
        }
    }

    private deliver(event: ChatEvent) {
        for (const listener of this.listeners) this.safe(listener, event);
    }

    private safe(listener: Listener, event: ChatEvent) {
        try {
            listener(event);
        } catch {
            this.logger.warn("Chat event listener failed");
        }
    }
}
