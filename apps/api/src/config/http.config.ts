import type { INestApplication } from "@nestjs/common";
import { VersioningType } from "@nestjs/common";
import cookieParser from "cookie-parser";
import { AuthCookieProvider } from "../providers/auth-cookie.provider";
import { securityHeaders } from "./security-headers";
import { parseTrustProxy } from "./trust-proxy";

export function configureHttp(app: INestApplication): void {
    const cookies = app.get(AuthCookieProvider);
    // Needed so req.ip (used by rate limiting) is the real client behind a proxy.
    app.getHttpAdapter()
        .getInstance()
        .set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY));
    app.getHttpAdapter().getInstance().disable("x-powered-by");
    app.use(securityHeaders);
    app.use(cookieParser());
    app.enableCors({
        origin: cookies.clientOrigin,
        credentials: true,
        exposedHeaders: ["Retry-After"],
        methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-ReOwn-Client", "X-HCaptcha-Response"],
    });
    app.enableVersioning({
        type: VersioningType.URI,
        prefix: "api/v",
        defaultVersion: "1",
    });
}
