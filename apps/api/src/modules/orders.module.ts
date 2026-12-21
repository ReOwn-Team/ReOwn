import { Module } from "@nestjs/common";
import { OrdersController } from "../controllers/orders.controller";
import { ReviewsController } from "../controllers/reviews.controller";
import { PrismaModule } from "../prisma/prisma.module";
import { OrdersService } from "../services/orders.service";
import { ReviewsService } from "../services/reviews.service";
import { UsersModule } from "./users.module";

@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [OrdersController, ReviewsController],
    providers: [OrdersService, ReviewsService],
})
export class OrdersModule {}
