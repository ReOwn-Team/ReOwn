/**
 * Startup check for production settings. Called from main.ts only, so tests and
 * the OpenAPI export are not affected.
 */
export function checkProductionEnv(
    env: NodeJS.ProcessEnv,
    warn: (message: string) => void,
): void {
    if (env.NODE_ENV !== "production") return;
    if ((env.BFF_SHARED_SECRET?.length ?? 0) < 32) {
        if (env.ALLOW_SHARED_RATE_LIMIT !== "true")
            throw new Error(
                "BFF_SHARED_SECRET (at least 32 characters) is required in production; set ALLOW_SHARED_RATE_LIMIT=true to start without it",
            );
        warn(
            "BFF_SHARED_SECRET is not set; web visitors share one rate-limit bucket",
        );
    }
    if (!env.TRUST_PROXY?.trim())
        warn(
            "TRUST_PROXY is not set; behind a proxy all clients appear as one IP",
        );
    if (!env.REDIS_URL?.trim())
        warn("REDIS_URL is not set; rate limits are per process");
}
