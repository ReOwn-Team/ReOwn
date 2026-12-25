import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

const INTERVAL_MS = 60 * 60 * 1000;
export const PRODUCT_VIEW_RETENTION_DAYS = 7;

/**
 * `product_views` only deduplicates counting within a day, so old rows are
 * dropped. `products.view_count` is not affected.
 */
@Injectable()
export class ProductViewsJob implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ProductViewsJob.name);
    private timer?: ReturnType<typeof setInterval>;

    constructor(private readonly prisma: PrismaService) {}

    onModuleInit() {
        if (process.env.NODE_ENV === "test") return;
        const tick = () =>
            void this.run().catch(() =>
                this.logger.warn("View cleanup failed; will retry"),
            );
        this.timer = setInterval(tick, INTERVAL_MS);
        this.timer.unref();
        tick();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    async run(now = new Date()): Promise<void> {
        const cutoff = new Date(
            now.getTime() - PRODUCT_VIEW_RETENTION_DAYS * 24 * 60 * 60 * 1000,
        );
        await this.prisma.productView.deleteMany({
            where: { day: { lt: cutoff } },
        });
    }
}
