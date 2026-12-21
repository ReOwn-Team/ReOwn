import { HttpException, Injectable } from "@nestjs/common";
import { RedisService } from "../redis/redis.service";

const MAX_FAILURES = 5;
const WINDOW_SECONDS = 900;

/**
 * Per-account throttle for "current password" guesses on the authenticated
 * change-password endpoint, so a stolen access token cannot be used to
 * brute-force the password even from many IPs.
 */
@Injectable()
export class PasswordAttemptStore {
    constructor(private readonly redis: RedisService) {}
    private key(userId: string) {
        return `${this.redis.prefix}pwchange:fail:${userId}`;
    }
    async assertAllowed(userId: string) {
        const ttl = Number(
            await this.redis.atomic(
                `local n=tonumber(redis.call('GET',KEYS[1]) or '0'); if n>=tonumber(ARGV[1]) then return math.max(redis.call('TTL',KEYS[1]),1) end; return 0`,
                [this.key(userId)],
                [String(MAX_FAILURES)],
            ),
        );
        if (ttl > 0)
            throw new HttpException(
                {
                    statusCode: 429,
                    message: "Too many attempts; try again later",
                    retryAfter: ttl,
                },
                429,
            );
    }
    async recordFailure(userId: string) {
        await this.redis.atomic(
            `local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n`,
            [this.key(userId)],
            [String(WINDOW_SECONDS)],
        );
    }
    async clear(userId: string) {
        await this.redis.atomic(
            "return redis.call('DEL',KEYS[1])",
            [this.key(userId)],
            [],
        );
    }
}
