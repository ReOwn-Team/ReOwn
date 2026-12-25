import {
    HttpException,
    MiddlewareConsumer,
    Module,
    UnauthorizedException,
    type INestApplication,
    type NestModule,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    jest,
} from "@jest/globals";
import type { AddressInfo } from "node:net";
import { configureHttp } from "../../../src/config/http.config";
import { PasswordController } from "../../../src/controllers/password.controller";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { CookieCsrfGuard } from "../../../src/guards/cookie-csrf.guard";
import { PasswordResetService } from "../../../src/otp/password-reset.service";
import { UsersModule } from "../../../src/modules/users.module";
import type { RedisService } from "../../../src/redis/redis.service";
import { AccessTokenProvider } from "../../../src/providers/access-token.provider";
import { AuthCookieProvider } from "../../../src/providers/auth-cookie.provider";
import { SessionsService } from "../../../src/services/sessions.service";
import { UsersService } from "../../../src/services/users.service";

const userId = "62b396d8-6381-4890-aee0-59a486f325c0";
const validReset = {
    email: "test@example.com",
    code: "123456",
    newPassword: "new-password-123",
};
const validChange = {
    currentPassword: "old-password",
    newPassword: "new-password-123",
};

describe("PasswordController (HTTP)", () => {
    const keys = [
        "NODE_ENV",
        "CLIENT_ORIGIN",
        "COOKIE_SECURE",
        "COOKIE_SAMESITE",
    ] as const;
    const previous = Object.fromEntries(
        keys.map((key) => [key, process.env[key]]),
    );
    const reset = {
        request: jest.fn<PasswordResetService["request"]>(),
        confirm: jest.fn<PasswordResetService["confirm"]>(),
    };
    const users = {
        changePassword: jest.fn<UsersService["changePassword"]>(),
        findActiveProfile: jest.fn<UsersService["findActiveProfile"]>(),
    };
    const tokens = { verify: jest.fn<AccessTokenProvider["verify"]>() };
    const sessions = {
        assertActive: jest.fn<SessionsService["assertActive"]>(),
    };
    let app: INestApplication;
    let base: string;

    beforeAll(async () => {
        Object.assign(process.env, {
            NODE_ENV: "test",
            CLIENT_ORIGIN: "http://localhost:5173",
            COOKIE_SECURE: "true",
            COOKIE_SAMESITE: "lax",
        });
        const module = await Test.createTestingModule({
            controllers: [PasswordController],
            providers: [
                AuthCookieProvider,
                CookieCsrfGuard,
                AccessTokenGuard,
                { provide: PasswordResetService, useValue: reset },
                { provide: UsersService, useValue: users },
                { provide: AccessTokenProvider, useValue: tokens },
                { provide: SessionsService, useValue: sessions },
            ],
        }).compile();
        app = module.createNestApplication({ logger: false });
        configureHttp(app);
        await app.listen(0, "127.0.0.1");
        base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/auth/password`;
    });
    beforeEach(() => {
        jest.resetAllMocks();
        reset.request.mockResolvedValue(undefined);
        reset.confirm.mockResolvedValue(undefined);
        users.changePassword.mockResolvedValue(undefined);
        users.findActiveProfile.mockResolvedValue({ id: userId } as Awaited<
            ReturnType<UsersService["findActiveProfile"]>
        >);
        tokens.verify.mockReturnValue({ userId, familyId: "family" });
        sessions.assertActive.mockResolvedValue(undefined);
    });
    afterAll(async () => {
        await app?.close();
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    });
    function post(
        path: string,
        body: unknown,
        headers: Record<string, string> = {},
    ) {
        return fetch(`${base}/${path}`, {
            method: "POST",
            headers: {
                Origin: "http://localhost:5173",
                "X-ReOwn-Client": "web",
                "Content-Type": "application/json",
                ...headers,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(5000),
        });
    }
    it("accepts and normalizes reset requests without revealing account existence", async () => {
        const response = await post("reset/request", {
            email: " Test@Example.com ",
        });
        expect(response.status).toBe(204);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.text()).toBe("");
        expect(reset.request).toHaveBeenCalledWith({
            email: "test@example.com",
        });
        expect(response.headers.get("set-cookie")).toBeNull();
    });
    it.each([
        ["reset/confirm", validReset],
        ["change", validChange],
    ] as const)(
        "clears refresh cookie on successful %s",
        async (path, body) => {
            const response = await post(path, body, {
                Authorization: "Bearer token",
            });
            expect(response.status).toBe(204);
            expect(response.headers.get("cache-control")).toBe("no-store");
            expect(response.headers.get("set-cookie")).toContain(
                "__Secure-reown_refresh=;",
            );
            expect(response.headers.get("set-cookie")).toContain(
                "Path=/api/v1/auth",
            );
            if (path === "change")
                expect(users.changePassword).toHaveBeenCalledWith(
                    userId,
                    "old-password",
                    "new-password-123",
                );
            else expect(reset.confirm).toHaveBeenCalledWith(validReset);
        },
    );
    it.each([
        ["reset/request", { email: "bad" }],
        ["reset/confirm", { ...validReset, code: "123" }],
        ["change", { ...validChange, newPassword: "short" }],
        ["change", { ...validChange, userId: "other" }],
    ] as const)("rejects invalid %s bodies", async (path, body) => {
        const response = await post(path, body, {
            Authorization: "Bearer token",
        });
        expect(response.status).toBe(400);
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(reset.request).not.toHaveBeenCalled();
        expect(reset.confirm).not.toHaveBeenCalled();
        expect(users.changePassword).not.toHaveBeenCalled();
    });
    it.each([
        ["reset/request", { email: "test@example.com" }],
        ["reset/confirm", validReset],
        ["change", validChange],
    ] as const)("requires CSRF headers for %s", async (path, body) => {
        const response = await post(path, body, {
            Origin: "http://evil.example",
            Authorization: "Bearer token",
        });
        expect(response.status).toBe(403);
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(reset.request).not.toHaveBeenCalled();
        expect(reset.confirm).not.toHaveBeenCalled();
        expect(users.changePassword).not.toHaveBeenCalled();
    });
    it("requires an active bearer session for password change", async () => {
        const response = await post("change", validChange);
        expect(response.status).toBe(401);
        expect(users.changePassword).not.toHaveBeenCalled();
        expect(response.headers.get("set-cookie")).toBeNull();
    });
    it("propagates invalid reset code and incorrect current password without clearing cookies", async () => {
        reset.confirm.mockRejectedValue(
            new UnauthorizedException("Invalid code"),
        );
        users.changePassword.mockRejectedValue(
            new UnauthorizedException("Invalid credentials"),
        );
        for (const [path, body] of [
            ["reset/confirm", validReset],
            ["change", validChange],
        ] as const) {
            const response = await post(path, body, {
                Authorization: "Bearer token",
            });
            expect(response.status).toBe(401);
            expect(response.headers.get("set-cookie")).toBeNull();
        }
    });
    it("forwards reset cooldown as Retry-After", async () => {
        reset.request.mockRejectedValue(
            new HttpException({ message: "Wait", retryAfter: 90 }, 429),
        );
        const response = await post("reset/request", {
            email: "test@example.com",
        });
        expect(response.status).toBe(429);
        expect(response.headers.get("retry-after")).toBe("90");
    });

    it("applies the module's rate limits and no-store headers over HTTP", async () => {
        @Module({
            controllers: [PasswordController],
            providers: [
                AuthCookieProvider,
                CookieCsrfGuard,
                AccessTokenGuard,
                { provide: PasswordResetService, useValue: reset },
                { provide: UsersService, useValue: users },
                { provide: AccessTokenProvider, useValue: tokens },
                { provide: SessionsService, useValue: sessions },
            ],
        })
        class RateLimitTestModule implements NestModule {
            configure(consumer: MiddlewareConsumer) {
                new UsersModule({
                    createRateLimitStore: () => undefined,
                } as unknown as RedisService).configure(consumer);
            }
        }
        const module = await Test.createTestingModule({
            imports: [RateLimitTestModule],
        }).compile();
        const limitedApp = module.createNestApplication({ logger: false });
        configureHttp(limitedApp);
        await limitedApp.listen(0, "127.0.0.1");
        const port = (limitedApp.getHttpServer().address() as AddressInfo).port;
        try {
            for (const [path, body, limit] of [
                ["reset/request", { email: "test@example.com" }, 10],
                ["reset/confirm", validReset, 30],
                ["change", validChange, 0],
            ] as const) {
                let response: Response | undefined;
                for (let count = 0; count <= limit; count++) {
                    response = await fetch(
                        `http://127.0.0.1:${port}/api/v1/auth/password/${path}`,
                        {
                            method: "POST",
                            headers: {
                                Origin: "http://localhost:5173",
                                "X-ReOwn-Client": "web",
                                "Content-Type": "application/json",
                                Authorization: "Bearer token",
                            },
                            body: JSON.stringify(body),
                            signal: AbortSignal.timeout(5000),
                        },
                    );
                    expect(response.status).toBe(count === limit ? 429 : 204);
                }
                expect(response?.headers.get("retry-after")).toBeTruthy();
                expect(response?.headers.get("cache-control")).toBe("no-store");
            }
        } finally {
            await limitedApp.close();
        }
    });
});
