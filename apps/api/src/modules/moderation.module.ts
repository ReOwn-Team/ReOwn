import { Module } from "@nestjs/common";
import {
    AdminModerationController,
    ModerationController,
} from "../controllers/moderation.controller";
import { AdminGuard } from "../inspection/admin.guard";
import { PrismaModule } from "../prisma/prisma.module";
import { KeywordFilterService } from "../services/keyword-filter.service";
import { ModerationService } from "../services/moderation.service";
import { NotificationsModule } from "../notifications/notifications.module";
import { UsersModule } from "./users.module";

@Module({
    imports: [PrismaModule, UsersModule, NotificationsModule],
    controllers: [ModerationController, AdminModerationController],
    providers: [ModerationService, KeywordFilterService, AdminGuard],
    exports: [KeywordFilterService, ModerationService],
})
export class ModerationModule {}
