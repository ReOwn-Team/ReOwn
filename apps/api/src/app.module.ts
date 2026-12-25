import "dotenv/config";
import { ProductsModule } from "./modules/products.module";
import { CreditModule } from "./credit/credit.module";
import { MarketplaceModule } from "./marketplace/marketplace.module";
import { AdminModule } from "./modules/admin.module";
import { KycModule } from "./modules/kyc.module";
import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";
import { ReadinessController } from "./readiness.controller";
import { RedisModule } from "./redis/redis.module";
import { PrismaModule } from "./prisma/prisma.module";
import { UsersModule } from "./modules/users.module";

@Module({
    imports: [
        PrismaModule,
        RedisModule,
        UsersModule,
        ProductsModule,
        KycModule,
        AdminModule,
        CreditModule,
        MarketplaceModule,
    ],
    controllers: [HealthController, ReadinessController],
    exports: [PrismaModule],
})
export class AppModule {}
