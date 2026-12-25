import { Module } from "@nestjs/common";
import {
    AdminOrderDisputesController,
    OrdersController,
} from "../controllers/orders.controller";
import { AdminGuard } from "../inspection/admin.guard";
import { ModerationModule } from "./moderation.module";
import { ReviewsController } from "../controllers/reviews.controller";
import { PrismaModule } from "../prisma/prisma.module";
import { OrdersService } from "../services/orders.service";
import { ReviewsService } from "../services/reviews.service";
import { NotificationsModule } from "../notifications/notifications.module";
import { UsersModule } from "./users.module";
import { ExpiredReservationsJob } from "../orders/expired-reservations.job";

@Module({
    imports: [PrismaModule, UsersModule, ModerationModule, NotificationsModule],
    controllers: [
        OrdersController,
        AdminOrderDisputesController,
        ReviewsController,
    ],
    providers: [
        OrdersService,
        ReviewsService,
        AdminGuard,
        ExpiredReservationsJob,
    ],
})
export class OrdersModule {}
