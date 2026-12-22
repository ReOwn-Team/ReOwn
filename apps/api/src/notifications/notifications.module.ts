import { Module } from "@nestjs/common";
import { NotificationsController } from "../controllers/notifications.controller";
import { UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import { PrismaModule } from "../prisma/prisma.module";
import { UsersModule } from "../modules/users.module";
import { NotificationsService } from "./notifications.service";

/** In-app notification center (list, unread count, mark read). */
@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [NotificationsController],
    providers: [NotificationsService, UserRateLimitGuard],
    exports: [NotificationsService],
})
export class NotificationsModule {}
