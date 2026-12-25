import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { UsersModule } from "../modules/users.module";
import { UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import { PushController } from "./push.controller";
import { PushService } from "./push.service";

@Module({ imports: [PrismaModule, UsersModule], controllers: [PushController], providers: [PushService, UserRateLimitGuard], exports: [PushService] })
export class PushModule {}
