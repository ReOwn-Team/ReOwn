export function redisPrefix(value = process.env.REDIS_KEY_PREFIX ?? "reown:"): string {
    if (!value || !/^[a-zA-Z0-9:_-]+$/.test(value))
        throw new Error("REDIS_KEY_PREFIX must contain only letters, numbers, colon, underscore or hyphen");
    return value.endsWith(":") ? value : `${value}:`;
}

export function redisUrl(value = process.env.REDIS_URL): URL | undefined {
    if (!value?.trim()) return;
    try {
        const url = new URL(value.trim());
        if (!["redis:", "rediss:"].includes(url.protocol) || !url.hostname || url.search || url.hash)
            throw new Error();
        decodeURIComponent(url.username);
        decodeURIComponent(url.password);
        const database = url.pathname.slice(1);
        if (database && (!/^\d+$/.test(database) || !Number.isSafeInteger(Number(database)))) throw new Error();
        return url;
    } catch {
        throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL with valid encoded credentials");
    }
}

export function redisQueueConnection(url: URL) {
    return {
        host: url.hostname.replace(/^\[|\]$/g, ""),
        port: Number(url.port || 6379),
        username: url.username ? decodeURIComponent(url.username) : undefined,
        password: url.password ? decodeURIComponent(url.password) : undefined,
        db: Number(url.pathname.slice(1) || 0),
        ...(url.protocol === "rediss:" ? { tls: {} } : {}),
        connectTimeout: 3000,
    };
}
