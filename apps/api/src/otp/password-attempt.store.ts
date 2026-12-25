import { HttpException, Injectable } from "@nestjs/common";
import { RedisService } from "../redis/redis.service";

const MAX_FAILURES = 5;
const WINDOW_SECONDS = 900;

/** Checks the limit and takes a slot in one step. Returns 0, or the wait in seconds. */
const RESERVE = `local n=tonumber(redis.call('GET',KEYS[1]) or '0'); if n>=tonumber(ARGV[1]) then return math.max(redis.call('TTL',KEYS[1]),1) end; if redis.call('INCR',KEYS[1])==1 then redis.call('EXPIRE',KEYS[1],ARGV[2]) end; return 0`;
/** Gives a slot back without extending the window. */
const RELEASE = `if tonumber(redis.call('GET',KEYS[1]) or '0')>0 then return redis.call('DECR',KEYS[1]) end; return 0`;

/**
 * Per-account throttle for "current password" checks on authenticated
 * endpoints, so a stolen access token cannot be used to guess the password
 * even from many IPs.
 *
 * Call `reserve()` before verifying. Then `clear()` on success, `release()`
 * when the check could not be completed, and nothing for a wrong password.
 */
@Injectable()
export class PasswordAttemptStore {
    constructor(private readonly redis: RedisService) {}
    private key(userId: string) {
        return `${this.redis.prefix}pwchange:fail:${userId}`;
    }
    async reserve(userId: string) {
        const ttl = Number(
            await this.redis.atomic(
                RESERVE,
                [this.key(userId)],
                [String(MAX_FAILURES), String(WINDOW_SECONDS)],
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
    async release(userId: string) {
        await this.redis.atomic(RELEASE, [this.key(userId)], []);
    }
    async clear(userId: string) {
        await this.redis.atomic(
            "return redis.call('DEL',KEYS[1])",
            [this.key(userId)],
            [],
        );
    }
}
