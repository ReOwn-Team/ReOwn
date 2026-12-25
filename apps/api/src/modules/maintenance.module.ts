import { Module } from "@nestjs/common";
import { AccountErasureJob } from "../maintenance/account-erasure.job";
import { ProductViewsJob } from "../maintenance/product-views.job";
import { StorageDeletionJob } from "../maintenance/storage-deletion.job";
import { PrismaModule } from "../prisma/prisma.module";
import { ProductStorageService } from "../storage/product-storage.service";

/** Periodic housekeeping jobs. */
@Module({
    imports: [PrismaModule],
    providers: [
        ProductStorageService,
        StorageDeletionJob,
        ProductViewsJob,
        AccountErasureJob,
    ],
})
export class MaintenanceModule {}
