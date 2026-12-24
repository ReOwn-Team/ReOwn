import { Module } from "@nestjs/common";
import { ProductViewsJob } from "../maintenance/product-views.job";
import { StorageDeletionJob } from "../maintenance/storage-deletion.job";
import { PrismaModule } from "../prisma/prisma.module";
import { ProductStorageService } from "../storage/product-storage.service";

/** Periodic housekeeping jobs. */
@Module({
    imports: [PrismaModule],
    providers: [ProductStorageService, StorageDeletionJob, ProductViewsJob],
})
export class MaintenanceModule {}
