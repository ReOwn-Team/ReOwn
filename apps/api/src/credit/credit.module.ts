import { Module } from "@nestjs/common";
import { AdminGuard } from "../inspection/admin.guard";
import { PrismaModule } from "../prisma/prisma.module";
import { UsersModule } from "../modules/users.module";
import { AdminCreditController, CreditController } from "./credit.controller";
import { CreditService } from "./credit.service";

@Module({
    imports: [PrismaModule, UsersModule],
    controllers: [CreditController, AdminCreditController],
    providers: [CreditService, AdminGuard],
})
export class CreditModule {}
