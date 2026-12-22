import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { UsersModule } from "./users.module";
import { ListingManagementController } from "../controllers/listing-management.controller";
import { SavedSearchesController } from "../controllers/saved-searches.controller";
import { ListingManagementService } from "../services/listing-management.service";
import { SavedSearchesService } from "../services/saved-searches.service";
import { UserRateLimitGuard } from "../guards/user-rate-limit.guard";

/** Seller listing actions (bump, renew, sold, price) and saved searches. */
@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [ListingManagementController, SavedSearchesController],
    providers: [ListingManagementService, SavedSearchesService, UserRateLimitGuard],
    exports: [ListingManagementService, SavedSearchesService],
})
export class ListingManagementModule {}
