import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createECDH, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { configureHttp } from "../../../src/config/http.config";
import { AuthCookieProvider } from "../../../src/providers/auth-cookie.provider";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { UserRateLimitGuard } from "../../../src/guards/user-rate-limit.guard";
import { PushController } from "../../../src/push/push.controller";
import { PushService } from "../../../src/push/push.service";

describe("PushController", () => {
    let app: INestApplication;
    let url: string;
    let saved = 0;

    const previousOrigin = process.env.CLIENT_ORIGIN;

    beforeAll(async () => {
        process.env.CLIENT_ORIGIN = "http://localhost:5173";
        const module = await Test.createTestingModule({
            controllers: [PushController],
            providers: [
                UserRateLimitGuard,
                AuthCookieProvider,
                {
                    provide: PushService,
                    useValue: { subscribe: async () => void saved++ },
                },
            ],
        })
            .overrideGuard(AccessTokenGuard)
            .useValue({
                canActivate: (context: {
                    switchToHttp(): {
                        getRequest(): { user?: { id: string }; headers: Record<string, string> };
                    };
                }) => {
                    const request = context.switchToHttp().getRequest();
                    request.user = { id: request.headers["x-test-user"] };
                    return true;
                },
            })
            .compile();
        app = module.createNestApplication({ logger: false });
        configureHttp(app);
        await app.listen(0, "127.0.0.1");
        const { port } = app.getHttpServer().address() as AddressInfo;
        url = `http://127.0.0.1:${port}/api/v1/push/subscriptions`;
    });

    afterAll(async () => {
        await app?.close();
        if (previousOrigin === undefined) delete process.env.CLIENT_ORIGIN;
        else process.env.CLIENT_ORIGIN = previousOrigin;
    });

    it("limits how often one user can register a subscription", async () => {
        const ecdh = createECDH("prime256v1");
        const body = JSON.stringify({
            endpoint: "https://fcm.googleapis.com/fcm/send/test",
            keys: {
                p256dh: ecdh.generateKeys().toString("base64url"),
                auth: randomBytes(16).toString("base64url"),
            },
        });
        const send = (user: string) =>
            fetch(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Test-User": user,
                },
                body,
            });
        for (let i = 0; i < 20; i++) expect((await send("u1")).status).toBe(204);
        const blocked = await send("u1");
        expect(blocked.status).toBe(429);
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
        expect((await send("u2")).status).toBe(204);
        expect(saved).toBe(21);
    });
});
