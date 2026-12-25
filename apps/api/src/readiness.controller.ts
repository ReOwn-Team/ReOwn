import { Controller, Get, Header, ServiceUnavailableException } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "./prisma/prisma.service";
import { RedisService } from "./redis/redis.service";

const readinessSchema = {
    type: "object" as const,
    required: ["status", "dependencies"],
    properties: {
        status: { type: "string" as const, enum: ["ready", "not_ready"] },
        dependencies: { type: "object" as const, required: ["database", "redis"], properties: {
            database: { type: "string" as const, enum: ["up", "down"] },
            redis: { type: "string" as const, enum: ["up", "down"] },
        } },
    },
};
@ApiTags("health")
@Controller("health")
export class ReadinessController {
    constructor(private readonly db: PrismaService, private readonly redis: RedisService) {}

    @Get("ready")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "readinessCheck", summary: "Check database and Redis readiness", description: "Requires Redis for OTP/session operation; does not change process liveness. Database checkout/query and Redis commands have driver deadlines." })
    @ApiResponse({ status: 200, schema: readinessSchema })
    @ApiResponse({ status: 503, schema: readinessSchema })
    async check() {
        const [database, redis] = await Promise.all([
            this.db.$queryRaw`SELECT 1`.then(() => "up" as const, () => "down" as const),
            this.redis.ping().then(ready => ready ? "up" as const : "down" as const, () => "down" as const),
        ]);
        const result = { status: database === "up" && redis === "up" ? "ready" : "not_ready", dependencies: { database, redis } };
        if (result.status !== "ready") throw new ServiceUnavailableException(result);
        return result;
    }
}
