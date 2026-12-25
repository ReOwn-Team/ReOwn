import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { freshExpiry, listingExpiryDays } from "../services/listing-policy";

const INTERVAL_MS = 60 * 60 * 1000;
const BATCH = 200;
export const EXPIRY_ENABLED_ACTION = "system.listing_expiry.enabled";
export const EXPIRY_ENABLED_ID = "00000000-0000-4000-8000-000000000060";

/**
 * Hides published listings that were not renewed in time. The first run gives
 * every visible listing a full period counted from that moment, so turning the
 * feature on never hides existing listings at once.
 */
@Injectable()
export class ListingExpiryJob implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ListingExpiryJob.name);
    private timer?: ReturnType<typeof setInterval>;
    private running = false;

    constructor(private readonly prisma: PrismaService) {}

    onModuleInit() {
        if (process.env.NODE_ENV === "test") return;
        const tick = () =>
            void this.run().catch(() =>
                this.logger.warn("Listing expiry failed; will retry"),
            );
        this.timer = setInterval(tick, INTERVAL_MS);
        this.timer.unref();
        tick();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    async run(now = new Date()): Promise<void> {
        if (this.running || !listingExpiryDays()) return;
        this.running = true;
        try {
            await this.start(now);
            const visible = { status: "published", deletedAt: null };
            await this.prisma.product.updateMany({
                where: { ...visible, expiresAt: null },
                data: freshExpiry(now),
            });
            // amount 0 means an order holds the item; leave it alone meanwhile.
            const due = { ...visible, amount: { gt: 0 }, expiresAt: { lte: now } };
            const rows = await this.prisma.product.findMany({
                where: due,
                select: { id: true },
                orderBy: { expiresAt: "asc" },
                take: BATCH,
            });
            // One transaction per listing, so a failing row does not block the rest.
            for (const { id } of rows) {
                try {
                    await this.prisma.$transaction(async (tx) => {
                        // The predicate is repeated so a concurrent renewal wins.
                        const hidden = await tx.product.updateMany({
                            where: { ...due, id },
                            data: { status: "hidden" },
                        });
                        if (hidden.count)
                            await tx.auditLog.create({
                                data: {
                                    actorType: "system",
                                    action: "listing.expired",
                                    entityType: "product",
                                    entityId: id,
                                },
                            });
                    });
                } catch {
                    // Driver errors can carry personal data; log no detail.
                    this.logger.warn("Expiry of one listing failed");
                }
            }
        } finally {
            this.running = false;
        }
    }

    /** One-time step, remembered in the audit log. */
    private async start(now: Date) {
        const started = await this.prisma.auditLog.findFirst({
            where: {
                entityType: "system",
                entityId: EXPIRY_ENABLED_ID,
                action: EXPIRY_ENABLED_ACTION,
            },
            select: { id: true },
        });
        if (started) return;
        const data = freshExpiry(now);
        await this.prisma.$transaction(async (tx) => {
            await tx.product.updateMany({
                where: {
                    status: "published",
                    deletedAt: null,
                    OR: [{ expiresAt: null }, { expiresAt: { lt: data.expiresAt } }],
                },
                data,
            });
            await tx.auditLog.create({
                data: {
                    actorType: "system",
                    action: EXPIRY_ENABLED_ACTION,
                    entityType: "system",
                    entityId: EXPIRY_ENABLED_ID,
                },
            });
        });
    }
}
