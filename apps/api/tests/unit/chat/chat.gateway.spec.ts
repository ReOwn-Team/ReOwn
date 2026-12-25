import "reflect-metadata";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { ChatEventsService } from "../../../src/chat/chat-events.service";
import { CHAT_WS_PATH, ChatGateway } from "../../../src/chat/chat.gateway";
import { ChatTicketProvider } from "../../../src/chat/chat-ticket.provider";
import { SessionEventsService } from "../../../src/redis/session-events.service";
import { realtimeUrl } from "../../../src/controllers/chat.controller";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "99999999-9999-4999-8999-999999999999";
const FAMILY = "77777777-7777-4777-8777-777777777777";
const ORIGIN = "http://localhost:5173";

let server: Server;
let gateway: ChatGateway;
let events: ChatEventsService;
let tickets: ChatTicketProvider;
let sessions: { assertActive: jest.Mock };
let sessionEvents: SessionEventsService;
let port: number;
const sockets: WebSocket[] = [];

beforeAll(async () => {
    process.env.JWT_SECRET = "x".repeat(40);
    server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    events = new ChatEventsService({ enabled: false } as any);
    tickets = new ChatTicketProvider();
    sessions = { assertActive: jest.fn().mockResolvedValue(undefined) };
    sessionEvents = new SessionEventsService({ enabled: false } as any);
    gateway = new ChatGateway(
        { httpAdapter: { getHttpServer: () => server } } as any,
        tickets,
        sessions as any,
        { clientOrigin: ORIGIN } as any,
        events,
        sessionEvents,
    );
    gateway.onModuleInit();
});
afterAll(async () => {
    gateway.onApplicationShutdown();
    for (const ws of sockets) ws.terminate();
    server.closeAllConnections();
    // Upgraded sockets are not tracked by http.Server; give terminated ones a tick to drain.
    await new Promise((resolve) => {
        server.close(resolve);
        setTimeout(resolve, 1000).unref();
    });
});

function connect(ticket: string, origin: string | null = ORIGIN, path = CHAT_WS_PATH) {
    return new Promise<{ ws: WebSocket; messages: any[]; error?: string }>((resolve) => {
        const messages: any[] = [];
        const ws = new WebSocket(`ws://127.0.0.1:${port}${path}?ticket=${encodeURIComponent(ticket)}`, {
            headers: origin !== null ? { Origin: origin } : {},
        });
        sockets.push(ws);
        ws.on("message", (data) => messages.push(JSON.parse(String(data))));
        ws.on("open", () => resolve({ ws, messages }));
        ws.on("unexpected-response", (_req, res) => {
            resolve({ ws, messages, error: String(res.statusCode) });
            res.resume();
        });
        ws.on("error", () => {});
    });
}
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const event = (userIds: string[], type: any = "message.created") => ({
    type,
    conversationId: "c1",
    userIds,
    data: { message: { id: "m1", body: "hi" } },
});

describe("ChatGateway", () => {
    it("rejects a foreign Origin, a missing ticket, a bad ticket and a replayed ticket", async () => {
        expect((await connect(tickets.issue(A, FAMILY), "https://evil.example")).error).toBe("403");
        expect((await connect(tickets.issue(A, FAMILY), null)).error).toBe("403");
        expect((await connect("")).error).toBe("401");
        expect((await connect("not-a-jwt")).error).toBe("401");
        const ticket = tickets.issue(A, FAMILY);
        const first = await connect(ticket);
        expect(first.error).toBeUndefined();
        expect((await connect(ticket)).error).toBe("401");
        first.ws.close();
    });

    it("does not accept an access token as a ticket", async () => {
        const { sign } = await import("jsonwebtoken");
        const access = sign({ sid: FAMILY }, process.env.JWT_SECRET!, {
            subject: A,
            issuer: "reown-api",
            audience: "reown-web",
            expiresIn: 60,
        });
        expect((await connect(access)).error).toBe("401");
    });

    it("rejects a ticket whose session has been revoked", async () => {
        sessions.assertActive.mockRejectedValueOnce(new Error("revoked"));
        expect((await connect(tickets.issue(A, FAMILY))).error).toBe("401");
    });

    it("delivers an event only to the two parties, never to other users", async () => {
        const a = await connect(tickets.issue(A, FAMILY));
        const b = await connect(tickets.issue(B, FAMILY));
        const c = await connect(tickets.issue(C, FAMILY));
        await wait();
        events.publish(event([A, B]));
        await wait();
        expect(a.messages.map((m) => m.type)).toEqual(["ready", "message.created"]);
        expect(b.messages.map((m) => m.type)).toEqual(["ready", "message.created"]);
        expect(c.messages.map((m) => m.type)).toEqual(["ready"]);
        expect(a.messages[1]).toMatchObject({ conversationId: "c1", message: { id: "m1" } });
        for (const s of [a, b, c]) s.ws.close();
    });

    it("ignores anything a client sends and keeps the connection", async () => {
        const a = await connect(tickets.issue(A, FAMILY));
        a.ws.send(JSON.stringify({ type: "message.created", userIds: [A], conversationId: "x" }));
        await wait();
        events.publish(event([B]));
        await wait();
        expect(a.messages.map((m) => m.type)).toEqual(["ready"]);
        expect(a.ws.readyState).toBe(WebSocket.OPEN);
        a.ws.close();
    });

    it("limits concurrent sockets per user", async () => {
        const open = [];
        for (let i = 0; i < 5; i++) open.push(await connect(tickets.issue(A, FAMILY)));
        expect(open.every((o) => !o.error)).toBe(true);
        expect((await connect(tickets.issue(A, FAMILY))).error).toBe("429");
        for (const o of open) o.ws.close();
        await wait();
    });

    it("does not interfere with other upgrade paths or plain HTTP", async () => {
        const other = new Promise<string>((resolve) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/other`, { headers: { Origin: ORIGIN } });
            ws.on("error", () => resolve("no-handler"));
            ws.on("open", () => resolve("opened"));
            // Nobody handles /other, so the socket is left hanging until the timeout.
            setTimeout(() => {
                ws.terminate();
                resolve("ignored");
            }, 300);
        });
        expect(["ignored", "no-handler"]).toContain(await other);
        const res = await fetch(`http://127.0.0.1:${port}/`);
        expect(await res.text()).toBe("ok");
    });
});

describe("ChatGateway session revocation", () => {
    const OTHER = "88888888-8888-4888-8888-888888888888";
    it.each([
        ["one session", { familyId: FAMILY }, [4401, null]],
        ["all but one", { keepFamilyId: FAMILY }, [null, 4401]],
        ["all sessions", {}, [4401, 4401]],
    ])("closes sockets for %s", async (_name, scope, expected) => {
        await wait();
        const first = await connect(tickets.issue(C, FAMILY));
        const second = await connect(tickets.issue(C, OTHER));
        const bystander = await connect(tickets.issue(B, FAMILY));
        const codes: (number | null)[] = [null, null];
        first.ws.on("close", (code) => (codes[0] = code));
        second.ws.on("close", (code) => (codes[1] = code));
        sessionEvents.publish({ userId: C, ...scope });
        await wait(150);
        expect(codes).toEqual(expected);
        expect(bystander.ws.readyState).toBe(WebSocket.OPEN);
        for (const s of [first, second, bystander]) s.ws.close();
        await wait();
    });
});

describe("realtimeUrl", () => {
    it("accepts wss and localhost ws only", () => {
        expect(realtimeUrl(undefined)).toBeNull();
        expect(realtimeUrl("wss://api.reown.vn/api/v1/chat/ws")).toContain("wss://api.reown.vn");
        expect(realtimeUrl("ws://localhost:3000/api/v1/chat/ws")).toContain("ws://localhost");
        expect(realtimeUrl("ws://api.reown.vn/x")).toBeNull();
        expect(realtimeUrl("https://x")).toBeNull();
        expect(realtimeUrl("wss://u:p@x")).toBeNull();
        expect(realtimeUrl("junk")).toBeNull();
    });
});
