import "dotenv/config";
import { ProductsModule } from "./modules/products.module";
import { AdminModule } from "./modules/admin.module";
import { ModerationModule } from "./modules/moderation.module";
import { KycModule } from "./modules/kyc.module";
import { FavoritesModule } from "./modules/favorites.module";
import { OrdersModule } from "./modules/orders.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { ListingManagementModule } from "./modules/listing-management.module";
import { ChatModule } from "./modules/chat.module";
import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";
import { PrismaModule } from "./prisma/prisma.module";
import { UsersModule } from "./modules/users.module";
import { RedisModule } from "./redis/redis.module";
import { MaintenanceModule } from "./modules/maintenance.module";

@Module({
    imports: [
        PrismaModule,
        RedisModule,
        UsersModule,
        ProductsModule,
        KycModule,
        AdminModule,
        FavoritesModule,
        OrdersModule,
        ModerationModule,
        ChatModule,
        NotificationsModule,
        ListingManagementModule,
        MaintenanceModule,
    ],
    controllers: [HealthController],
    exports: [PrismaModule],
})
export class AppModule {}
