import { Module } from "@nestjs/common";
import { UsersModule } from "../modules/users.module";
import { PrismaModule } from "../prisma/prisma.module";
import { MarketplaceController } from "./marketplace.controller";
import { MarketplaceService } from "./marketplace.service";

@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [MarketplaceController],
    providers: [MarketplaceService],
})
export class MarketplaceModule {}
