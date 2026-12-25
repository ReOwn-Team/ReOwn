import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { KycUserStatus } from "../dtos/kyc.dto";
import { PrismaService } from "../prisma/prisma.service";

const INTERVAL_MS = 60 * 60 * 1000;
const BATCH = 100;
const CHUNK = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DELETED = "deleted";
const OPEN_REPORTS = ["open", "in_review"];

/** Verified identity evidence is kept this long after account deletion. */
export const DELETED_KYC_RETENTION_DAYS = 30;
const DEFAULT_EVIDENCE_DAYS = 30;

/** Days chat evidence is kept after a report closes (REPORT_EVIDENCE_RETENTION_DAYS). */
export function reportEvidenceRetentionDays(
    raw = process.env.REPORT_EVIDENCE_RETENTION_DAYS,
): number {
    const value = raw?.trim();
    return value && /^\d{1,4}$/.test(value)
        ? Number(value)
        : DEFAULT_EVIDENCE_DAYS;
}

const hasContent: Prisma.MessageWhereInput = {
    OR: [{ body: { not: "" } }, { imageKeys: { isEmpty: false } }],
};

/** Threads of this user that are evidence for a report still being retained. */
async function heldConversations(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
): Promise<Prisma.ConversationWhereInput[]> {
    const cutoff = new Date(
        now.getTime() - reportEvidenceRetentionDays() * DAY_MS,
    );
    const reports = await tx.report.findMany({
        where: {
            AND: [
                {
                    OR: [
                        { status: { in: OPEN_REPORTS } },
                        { resolvedAt: { gt: cutoff } },
                        { resolvedAt: null, updatedAt: { gt: cutoff } },
                    ],
                },
                {
                    OR: [
                        { conversation: { buyerId: userId } },
                        { conversation: { sellerId: userId } },
                        { reportedUserId: userId },
                        { product: { sellerId: userId } },
                    ],
                },
            ],
        },
        select: {
            conversationId: true,
            reporterId: true,
            reportedUserId: true,
            productId: true,
            product: { select: { sellerId: true } },
        },
    });
    const held: Prisma.ConversationWhereInput[] = [];
    for (const report of reports) {
        if (report.conversationId) held.push({ id: report.conversationId });
        // Reports filed outside a thread cover the reporter's threads with this user.
        else if (report.reportedUserId === userId)
            held.push({
                OR: [
                    { buyerId: report.reporterId },
                    { sellerId: report.reporterId },
                ],
            });
        else if (report.productId && report.product?.sellerId === userId)
            held.push({
                productId: report.productId,
                buyerId: report.reporterId,
            });
    }
    return held;
}

/**
 * Blanks the messages a deleted account sent, except retained report
 * evidence, and queues their images for removal from storage. Must run in a
 * transaction. Safe to repeat.
 */
export async function eraseSentMessages(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
): Promise<void> {
    const held = await heldConversations(tx, userId, now);
    const rows = await tx.message.findMany({
        where: {
            senderId: userId,
            ...hasContent,
            ...(held.length ? { conversation: { NOT: { OR: held } } } : {}),
        },
        select: { id: true, imageKeys: true },
    });
    for (let start = 0; start < rows.length; start += CHUNK) {
        const chunk = rows.slice(start, start + CHUNK);
        const keys = chunk.flatMap((row) => row.imageKeys);
        if (keys.length)
            await tx.storageDeletion.createMany({
                data: keys.map((objectKey) => ({
                    objectKey,
                    reason: "account_deleted",
                })),
                skipDuplicates: true,
            });
        await tx.message.updateMany({
            where: { id: { in: chunk.map((row) => row.id) } },
            data: { body: "", imageKeys: [] },
        });
    }
}

/** Removes identity data of the given submissions; the row stays as a record. */
async function wipeSubmissions(
    tx: Prisma.TransactionClient,
    ids: string[],
    status: "withdrawn" | "expired",
    now: Date,
) {
    await tx.kycAsset.deleteMany({ where: { submissionId: { in: ids } } });
    await tx.kycSubmission.updateMany({
        where: { id: { in: ids } },
        data: {
            status,
            sealedPayload: new Uint8Array(0),
            studentIdHmac: "",
            faceScore: 0,
            flags: [],
            reason: null,
            purgedAt: now,
        },
    });
}

/**
 * Withdraws the submissions of a deleted account that still await review.
 * The caller must hold the user row lock.
 */
export async function withdrawPendingKyc(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
): Promise<void> {
    const pending = await tx.kycSubmission.findMany({
        where: { userId, status: "needs_review" },
        select: { id: true },
    });
    if (!pending.length) return;
    await wipeSubmissions(
        tx,
        pending.map((row) => row.id),
        "withdrawn",
        now,
    );
    await tx.user.update({
        where: { id: userId },
        data: { kycStatus: KycUserStatus.NONE },
    });
    for (const row of pending)
        await tx.auditLog.create({
            data: {
                actorType: "system",
                action: "kyc.withdrawn",
                entityType: "kyc_submission",
                entityId: row.id,
                metadata: { cause: "account_deleted" },
            },
        });
}

/**
 * Finishes what account deletion defers: chat evidence once its retention
 * ends, and identity evidence 30 days after deletion (later while a report
 * against the account is still open).
 */
@Injectable()
export class AccountErasureJob implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(AccountErasureJob.name);
    private timer?: ReturnType<typeof setInterval>;
    private running = false;

    constructor(private readonly prisma: PrismaService) {}

    onModuleInit() {
        if (process.env.NODE_ENV === "test") return;
        const tick = () =>
            void this.run().catch(() =>
                this.logger.warn("Account erasure failed; will retry"),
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
            // Accounts deleted before the date was recorded start their retention now.
            await this.prisma.user.updateMany({
                where: { status: DELETED, deletedAt: null },
                data: { deletedAt: now },
            });
            await this.forEachDeleted(
                { messagesSent: { some: hasContent } },
                (tx, userId) => eraseSentMessages(tx, userId, now),
            );
            await this.forEachDeleted(
                { kycSubmissions: { some: { status: "needs_review" } } },
                (tx, userId) => withdrawPendingKyc(tx, userId, now),
            );
            const cutoff = new Date(
                now.getTime() - DELETED_KYC_RETENTION_DAYS * DAY_MS,
            );
            await this.forEachDeleted(
                {
                    deletedAt: { lte: cutoff },
                    kycSubmissions: {
                        some: {
                            OR: [
                                { purgedAt: null },
                                { studentIdHmac: { not: "" } },
                                { assets: { some: {} } },
                            ],
                        },
                    },
                },
                (tx, userId) => this.purgeKyc(tx, userId, now),
            );
        } finally {
            this.running = false;
        }
    }

    private async purgeKyc(
        tx: Prisma.TransactionClient,
        userId: string,
        now: Date,
    ) {
        // Identity stays available while a report against the account is open.
        const openReports = await tx.report.count({
            where: {
                status: { in: OPEN_REPORTS },
                OR: [
                    { reportedUserId: userId },
                    { product: { sellerId: userId } },
                    {
                        reporterId: { not: userId },
                        conversation: {
                            OR: [{ buyerId: userId }, { sellerId: userId }],
                        },
                    },
                ],
            },
        });
        if (openReports > 0) return;
        const rows = await tx.kycSubmission.findMany({
            where: { userId },
            select: { id: true },
        });
        await wipeSubmissions(
            tx,
            rows.map((row) => row.id),
            "expired",
            now,
        );
        await tx.user.update({
            where: { id: userId },
            data: { kycStatus: KycUserStatus.NONE },
        });
        for (const row of rows)
            await tx.auditLog.create({
                data: {
                    actorType: "system",
                    action: "kyc.purged",
                    entityType: "kyc_submission",
                    entityId: row.id,
                    metadata: { cause: "account_deleted" },
                },
            });
    }

    /** One transaction per account, so a failing account does not block the rest. */
    private async forEachDeleted(
        where: Prisma.UserWhereInput,
        work: (tx: Prisma.TransactionClient, userId: string) => Promise<void>,
    ) {
        let after: string | undefined;
        for (;;) {
            const users = await this.prisma.user.findMany({
                where: {
                    ...where,
                    status: DELETED,
                    ...(after ? { id: { gt: after } } : {}),
                },
                select: { id: true },
                orderBy: { id: "asc" },
                take: BATCH,
            });
            for (const { id } of users) {
                try {
                    await this.prisma.$transaction(
                        async (tx) => {
                            // Same user-first lock order as KYC decisions.
                            await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
                            await work(tx, id);
                        },
                        { isolationLevel: "ReadCommitted", timeout: 30_000 },
                    );
                } catch {
                    // Driver errors can carry personal data; log no detail.
                    this.logger.warn("Erasure of one account failed");
                }
            }
            if (users.length < BATCH) return;
            after = users[users.length - 1].id;
        }
    }
}
