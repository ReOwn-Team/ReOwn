import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { ProductStorageService } from "../storage/product-storage.service";

const INTERVAL_MS = 5 * 60 * 1000;
const BATCH = 50;
const MAX_DELAY_MS = 24 * 60 * 60 * 1000;

/** Removes the stored objects queued in `storage_deletions`, backing off on failure. */
@Injectable()
export class StorageDeletionJob implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(StorageDeletionJob.name);
    private timer?: ReturnType<typeof setInterval>;
    private running = false;

    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: ProductStorageService,
    ) {}

    onModuleInit() {
        if (process.env.NODE_ENV === "test") return;
        const tick = () =>
            void this.run().catch(() =>
                this.logger.warn("Storage cleanup failed; will retry"),
            );
        this.timer = setInterval(tick, INTERVAL_MS);
        this.timer.unref();
        tick();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    async run(now = new Date()): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            const rows = await this.prisma.storageDeletion.findMany({
                where: { deletedAt: null, notBefore: { lte: now } },
                orderBy: { notBefore: "asc" },
                take: BATCH,
            });
            for (const row of rows) {
                try {
                    await this.storage.delete(row.objectKey);
                } catch (error) {
                    const attempts = row.attempts + 1;
                    const delay = Math.min(
                        60_000 * 2 ** Math.min(attempts, 20),
                        MAX_DELAY_MS,
                    );
                    await this.prisma.storageDeletion.update({
                        where: { id: row.id },
                        data: {
                            attempts,
                            notBefore: new Date(now.getTime() + delay),
                            // Only the error type: messages can contain object keys.
                            lastError: (error instanceof Error
                                ? error.name
                                : "UnknownError"
                            ).slice(0, 200),
                        },
                    });
                    continue;
                }
                await this.prisma.storageDeletion.update({
                    where: { id: row.id },
                    data: { deletedAt: now, lastError: null },
                });
            }
        } finally {
            this.running = false;
        }
    }
}
