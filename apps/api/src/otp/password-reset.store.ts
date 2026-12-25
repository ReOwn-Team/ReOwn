import {
    HttpException,
    Injectable,
    UnauthorizedException,
} from "@nestjs/common";
import { RedisService } from "../redis/redis.service";
import { activateChallenge, discardChallenge } from "./challenge.scripts";

export type ResetRecord = {
    version: string;
    digest: string;
    userId: string | null;
    fingerprint: string | null;
    ready: boolean;
};

const reserve = `
local lock=redis.call('PTTL',KEYS[4])
if lock>=0 then return math.max(1,math.ceil(lock/1000)) end
local cooldown=redis.call('PTTL',KEYS[2])
if cooldown>=0 then return math.max(1,math.ceil(cooldown/1000)) end
local count=redis.call('INCR',KEYS[3])
if count==1 then redis.call('EXPIRE',KEYS[3],3600) end
if count>5 then
 redis.call('SET',KEYS[4],'1','EX',21600)
 redis.call('DEL',KEYS[1])
 return 21600
end
redis.call('SET',KEYS[2],'1','EX',60)
redis.call('SET',KEYS[1],ARGV[1],'EX',300)
return 0`;

@Injectable()
export class PasswordResetStore {
    constructor(private readonly redis: RedisService) {}
    private keys(key: string) {
        const base = `${this.redis.prefix}otp:password-reset:${key}:`;
        return [
            base + "challenge",
            base + "cooldown",
            base + "requests",
            base + "lock",
        ];
    }
    async reserve(key: string, record: ResetRecord) {
        const retry = Number(
            await this.redis.atomic(reserve, this.keys(key), [
                JSON.stringify(record),
            ]),
        );
        if (retry > 0)
            throw new HttpException(
                {
                    message: "Wait before requesting another code",
                    retryAfter: retry,
                },
                429,
            );
    }
    async activate(key: string, version: string) {
        return (
            (await this.redis.atomic(
                activateChallenge,
                [this.keys(key)[0]],
                [version],
            )) === 1
        );
    }
    async discard(key: string, version: string) {
        await this.redis.atomic(
            discardChallenge,
            [this.keys(key)[0]],
            [version],
        );
    }
    async consume(key: string, digest: string): Promise<ResetRecord> {
        const result = await this.redis.atomic(
            `
if redis.call('EXISTS',KEYS[4])==1 then return false end
local raw=redis.call('GET',KEYS[1])
if not raw then return false end
local v=cjson.decode(raw)
if not v.ready or v.userId==cjson.null then return false end
if v.digest==ARGV[1] then
 redis.call('DEL',KEYS[1]); return raw
end
v.attempts=(v.attempts or 0)+1
if v.attempts>=5 then
 redis.call('DEL',KEYS[1])
else
 redis.call('SET',KEYS[1],cjson.encode(v),'KEEPTTL')
end
return false`,
            this.keys(key),
            [digest],
        );
        if (typeof result !== "string")
            throw new UnauthorizedException(
                "Reset code is invalid, expired or already used",
            );
        return JSON.parse(result) as ResetRecord;
    }
}
