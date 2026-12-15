import {
    Controller,
    Get,
    ServiceUnavailableException,
} from "@nestjs/common";
import {
    ApiExcludeEndpoint,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from "@nestjs/swagger";
import { schemaRef } from "./openapi/decorators";
import { PrismaService } from "./prisma/prisma.service";

@ApiTags("health")
@Controller("health")
export class HealthController {
    constructor(private readonly prisma: PrismaService) {}

    @ApiOperation({
        operationId: "healthCheck",
        summary: "Check API liveness",
        description: "Reports process liveness, not database readiness.",
    })
    @ApiOkResponse({ schema: schemaRef("HealthResponse") })
    @Get()
    check(): { status: string } {
        return { status: "ok" };
    }

    // Operational probe; intentionally kept out of the public OpenAPI contract.
    @ApiExcludeEndpoint()
    @Get("ready")
    async ready(): Promise<{ status: string }> {
        try {
            await this.prisma.$queryRaw`SELECT 1`;
        } catch {
            throw new ServiceUnavailableException();
        }
        return { status: "ok" };
    }
}
