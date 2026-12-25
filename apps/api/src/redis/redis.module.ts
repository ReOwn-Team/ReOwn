import { Global, Module } from "@nestjs/common";
import {
    RedisService,
    createRedisConnection,
    REDIS_CONNECTION,
} from "./redis.service";
import { SessionEventsService } from "./session-events.service";

@Global()
@Module({
    providers: [
        { provide: REDIS_CONNECTION, useFactory: createRedisConnection },
        RedisService,
        SessionEventsService,
    ],
    exports: [RedisService, SessionEventsService],
})
export class RedisModule {}
