import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { UsersModule } from "./users.module";
import { FavoritesController } from "../controllers/favorites.controller";
import { AddressesController } from "../controllers/addresses.controller";
import { FavoritesService } from "../services/favorites.service";
import { AddressesService } from "../services/addresses.service";
import { UserRateLimitGuard } from "../guards/user-rate-limit.guard";

/** Saved listings (favorites) and delivery address book. */
@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [FavoritesController, AddressesController],
    providers: [FavoritesService, AddressesService, UserRateLimitGuard],
})
export class FavoritesModule {}
