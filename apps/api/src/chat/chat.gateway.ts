import {
    Injectable,
    Logger,
    OnApplicationShutdown,
    OnModuleInit,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import {
    SessionEventsService,
    type SessionEvent,
} from "../redis/session-events.service";
import { AuthCookieProvider } from "../providers/auth-cookie.provider";
import { SessionsService } from "../services/sessions.service";
import { ChatEventsService, type ChatEvent } from "./chat-events.service";
import { ChatTicketProvider } from "./chat-ticket.provider";

export const CHAT_WS_PATH = "/api/v1/chat/ws";
const MAX_SOCKETS_PER_USER = 5;
const HEARTBEAT_MS = 30_000;
const REVALIDATE_MS = 5 * 60_000;

interface Client {
    socket: WebSocket;
    userId: string;
    familyId: string;
    alive: boolean;
}

/**
 * Server-push channel. It is deliberately one-way (the client sends no
 * commands): messages are sent through the authorised HTTP API, which is where
 * validation, rate limiting and the keyword filter live. Events are routed by
 * `event.userIds`, which the service fills from the stored conversation, so a
 * user only ever receives events for conversations they belong to.
 *
 * Handshake: the Origin header must equal CLIENT_ORIGIN (CSRF / cross-site
 * WebSocket hijacking) and `?ticket=` must be a valid single-use ticket minted
 * from a live session. Sockets close as soon as their session is revoked;
 * sessions are also re-checked every few minutes.
 */
@Injectable()
export class ChatGateway implements OnModuleInit, OnApplicationShutdown {
    private readonly logger = new Logger(ChatGateway.name);
    private readonly server = new WebSocketServer({
        noServer: true,
        maxPayload: 1024,
    });
    private readonly clients = new Map<string, Set<Client>>();
    private timers: NodeJS.Timeout[] = [];
    private unsubscribe?: () => void;
    private unsubscribeSessions?: () => void;
    private upgradeHandler?: (
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer,
    ) => void;

    constructor(
        private readonly adapterHost: HttpAdapterHost,
        private readonly tickets: ChatTicketProvider,
        private readonly sessions: SessionsService,
        private readonly cookies: AuthCookieProvider,
        private readonly events: ChatEventsService,
        private readonly sessionEvents: SessionEventsService,
    ) {}

    onModuleInit() {
        this.unsubscribe = this.events.subscribe((event) => this.dispatch(event));
        this.unsubscribeSessions = this.sessionEvents.subscribe((event) =>
            this.closeSessions(event),
        );
        const httpServer = this.adapterHost.httpAdapter?.getHttpServer?.() as
            | import("node:http").Server
            | undefined;
        if (httpServer) {
            this.upgradeHandler = (request, socket, head) =>
                void this.upgrade(request, socket, head);
            httpServer.on("upgrade", this.upgradeHandler);
            this.httpServer = httpServer;
        }
        this.timers = [
            setInterval(() => this.heartbeat(), HEARTBEAT_MS),
            setInterval(() => void this.revalidate(), REVALIDATE_MS),
        ];
        for (const timer of this.timers) timer.unref();
    }

    private httpServer?: import("node:http").Server;

    onApplicationShutdown() {
        this.unsubscribe?.();
        this.unsubscribeSessions?.();
        for (const timer of this.timers) clearInterval(timer);
        if (this.upgradeHandler) this.httpServer?.off("upgrade", this.upgradeHandler);
        for (const set of this.clients.values())
            for (const client of set) client.socket.close(1001, "shutdown");
        this.server.close();
    }

    get connectionCount() {
        let total = 0;
        for (const set of this.clients.values()) total += set.size;
        return total;
    }

    private reject(socket: Duplex, status: number, text: string) {
        socket.write(
            `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
        socket.destroy();
    }

    async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
        let url: URL;
        try {
            url = new URL(request.url ?? "", "http://localhost");
        } catch {
            return this.reject(socket, 400, "Bad Request");
        }
        // Not ours: leave it for any other upgrade listener.
        if (url.pathname !== CHAT_WS_PATH) return;
        if (request.headers.origin !== this.cookies.clientOrigin)
            return this.reject(socket, 403, "Forbidden");
        const ticket = url.searchParams.get("ticket") ?? "";
        let identity: { userId: string; familyId: string };
        try {
            if (ticket.length > 2048) throw new Error();
            identity = this.tickets.consume(ticket);
            await this.sessions.assertActive(identity.userId, identity.familyId);
        } catch {
            return this.reject(socket, 401, "Unauthorized");
        }
        if ((this.clients.get(identity.userId)?.size ?? 0) >= MAX_SOCKETS_PER_USER)
            return this.reject(socket, 429, "Too Many Requests");
        this.server.handleUpgrade(request, socket, head, (ws) =>
            this.attach(ws, identity),
        );
    }

    private attach(
        socket: WebSocket,
        identity: { userId: string; familyId: string },
    ) {
        const client: Client = { socket, ...identity, alive: true };
        let set = this.clients.get(identity.userId);
        if (!set) this.clients.set(identity.userId, (set = new Set()));
        set.add(client);
        socket.on("pong", () => (client.alive = true));
        // Clients never send commands; anything received is ignored (size-capped by maxPayload).
        socket.on("message", () => {});
        socket.on("error", () => {});
        socket.on("close", () => {
            set.delete(client);
            if (set.size === 0) this.clients.delete(identity.userId);
        });
        socket.send(JSON.stringify({ type: "ready" }));
    }

    /** Deliver only to the sockets of `event.userIds`. */
    dispatch(event: ChatEvent) {
        const payload = JSON.stringify({
            type: event.type,
            conversationId: event.conversationId,
            ...event.data,
        });
        for (const userId of new Set(event.userIds))
            for (const client of this.clients.get(userId) ?? [])
                if (client.socket.readyState === WebSocket.OPEN)
                    client.socket.send(payload);
    }

    private closeSessions({ userId, familyId, keepFamilyId }: SessionEvent) {
        for (const client of this.clients.get(userId) ?? []) {
            if (familyId !== undefined && client.familyId !== familyId)
                continue;
            if (keepFamilyId !== undefined && client.familyId === keepFamilyId)
                continue;
            client.socket.close(4401, "session ended");
        }
    }

    private heartbeat() {
        for (const set of this.clients.values())
            for (const client of set) {
                if (!client.alive) {
                    client.socket.terminate();
                    continue;
                }
                client.alive = false;
                client.socket.ping();
            }
    }

    private async revalidate() {
        for (const set of [...this.clients.values()])
            for (const client of [...set])
                try {
                    await this.sessions.assertActive(client.userId, client.familyId);
                } catch {
                    client.socket.close(4401, "session ended");
                }
    }
}
