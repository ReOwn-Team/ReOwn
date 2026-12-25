import {
    Body,
    Controller,
    Get,
    Header,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiOperation,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import { createReviewSchema, reviewsQuerySchema } from "../dtos/review.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { UserRateLimit, UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors, schemaRef } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { ReviewsService } from "../services/reviews.service";

@ApiTags("reviews")
@Controller({ version: "1" })
export class ReviewsController {
    constructor(private readonly reviews: ReviewsService) {}

    @Post("orders/:id/reviews")
    @UseGuards(AccessTokenGuard, UserRateLimitGuard)
    @UserRateLimit({ bucket: "reviews-write", limit: 10, windowMs: 60_000 })
    @ApiBearerAuth("accessToken")
    @ApiOperation({
        operationId: "reviewsCreate",
        summary: "Review the other party after a completed order (one per participant)",
    })
    @ApiBody({ schema: schemaRef("CreateReviewRequest") })
    @ApiResponse({ status: 201, schema: schemaRef("ReviewResponse") })
    @ApiErrors(400, 401, 404, 409, 422, 500)
    @Header("Cache-Control", "no-store")
    create(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
        @Body(new ZodValidationPipe(createReviewSchema))
        body: ReturnType<typeof createReviewSchema.parse>,
    ) {
        return this.reviews.create(user, id, body);
    }

    @Get("orders/:id/reviews")
    @UseGuards(AccessTokenGuard)
    @ApiBearerAuth("accessToken")
    @ApiOperation({
        operationId: "reviewsForOrder",
        summary: "Reviews on one of my orders",
    })
    @ApiResponse({
        status: 200,
        schema: { type: "array", items: schemaRef("ReviewResponse") },
    })
    @ApiErrors(400, 401, 404, 500)
    @Header("Cache-Control", "no-store")
    forOrder(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
    ) {
        return this.reviews.forOrder(user, id);
    }

    @Get("reviews/users/:userId")
    @ApiOperation({
        operationId: "reviewsForUser",
        summary: "Public reputation (from real reviews and KYC) and latest reviews of a user",
    })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiResponse({ status: 200, schema: schemaRef("UserReviewsResponse") })
    @ApiErrors(400, 404, 500)
    forUser(
        @Param("userId", new ParseUUIDPipe()) userId: string,
        @Query(new ZodValidationPipe(reviewsQuerySchema))
        query: ReturnType<typeof reviewsQuerySchema.parse>,
    ) {
        return this.reviews.forUser(userId, query.limit);
    }
}
