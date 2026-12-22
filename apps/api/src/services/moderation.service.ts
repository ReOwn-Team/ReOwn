import {
    BadRequestException,
    ConflictException,
    HttpException,
    HttpStatus,
    Injectable,
    NotFoundException,
    Optional,
} from "@nestjs/common";
import type {
    CreateReportInput,
    ResolveReportInput,
} from "../dtos/moderation.dto";
import { detectScamSignals } from "../moderation/scam-detector";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { KeywordFilterService } from "./keyword-filter.service";

export const REPORT_HOURLY_LIMIT = 5;
/** Messages shown to moderators around reported chat evidence. */
export const REPORT_CHAT_CONTEXT = 15;
const OPEN = ["open", "in_review"];

/**
 * Chat evidence attached by the chat module (never taken from the public
 * report body). The caller has already checked the reporter takes part in
 * the conversation and that the message belongs to it.
 */
export type ReportEvidence = {
    conversationId: string;
    messageId?: string | null;
};

const reportSelect = {
    id: true,
    reporterId: true,
    productId: true,
    orderId: true,
    reportedUserId: true,
    conversationId: true,
    messageId: true,
    reasonCode: true,
    description: true,
    status: true,
    assignedToId: true,
    resolutionNote: true,
    resolvedAt: true,
    createdAt: true,
} as const;

@Injectable()
export class ModerationService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly keywords: KeywordFilterService,
        @Optional() private readonly notifications?: NotificationsService,
    ) {}

    // ---- reports (any authenticated user) ----

    async createReport(
        reporterId: string,
        input: CreateReportInput,
        evidence?: ReportEvidence,
    ) {
        const since = new Date(Date.now() - 60 * 60 * 1000);
        const recent = await this.prisma.report.count({
            where: { reporterId, createdAt: { gte: since } },
        });
        if (recent >= REPORT_HOURLY_LIMIT)
            throw new HttpException(
                "Bạn báo cáo quá nhiều, vui lòng thử lại sau",
                HttpStatus.TOO_MANY_REQUESTS,
            );
        const isProduct = input.targetType === "product";
        if (isProduct) {
            const product = await this.prisma.product.findFirst({
                where: { id: input.targetId, deletedAt: null },
                select: { sellerId: true },
            });
            if (!product) throw new NotFoundException("Product not found");
            if (product.sellerId === reporterId)
                throw new BadRequestException(
                    "Không thể báo cáo tin của chính bạn",
                );
        } else {
            if (input.targetId === reporterId)
                throw new BadRequestException(
                    "Không thể báo cáo chính bạn",
                );
            const user = await this.prisma.user.findUnique({
                where: { id: input.targetId },
                select: { id: true },
            });
            if (!user) throw new NotFoundException("User not found");
        }
        const target = isProduct
            ? { productId: input.targetId }
            : { reportedUserId: input.targetId };
        const duplicate = await this.prisma.report.findFirst({
            where: { reporterId, ...target, status: { in: OPEN } },
            select: { id: true },
        });
        if (duplicate)
            throw new ConflictException("Bạn đã báo cáo mục này và đang chờ xử lý");
        const report = await this.prisma.report.create({
            data: {
                reporterId,
                ...target,
                ...(evidence
                    ? {
                          conversationId: evidence.conversationId,
                          messageId: evidence.messageId ?? null,
                      }
                    : {}),
                reasonCode: input.reasonCode,
                description: input.description,
                status: "open",
            },
            select: { id: true, status: true, createdAt: true },
        });
        return report;
    }

    // ---- blocks ----

    async block(blockerId: string, blockedId: string) {
        if (blockerId === blockedId)
            throw new BadRequestException("Không thể chặn chính bạn");
        const user = await this.prisma.user.findUnique({
            where: { id: blockedId },
            select: { id: true },
        });
        if (!user) throw new NotFoundException("User not found");
        await this.prisma.block.upsert({
            where: { blockerId_blockedId: { blockerId, blockedId } },
            create: { blockerId, blockedId },
            update: {},
        });
        return { blocked: true };
    }

    async unblock(blockerId: string, blockedId: string) {
        await this.prisma.block.deleteMany({ where: { blockerId, blockedId } });
        return { blocked: false };
    }

    async listBlocked(blockerId: string) {
        const rows = await this.prisma.block.findMany({
            where: { blockerId },
            orderBy: { createdAt: "desc" },
            take: 200,
            select: {
                createdAt: true,
                blocked: { select: { id: true, displayName: true } },
            },
        });
        return {
            items: rows.map((row) => ({
                id: row.blocked.id,
                displayName: row.blocked.displayName,
                blockedAt: row.createdAt,
            })),
        };
    }

    /** Shared helper for chat/orders: true when either user blocked the other. */
    async isBlockedEitherWay(a: string, b: string) {
        const count = await this.prisma.block.count({
            where: {
                OR: [
                    { blockerId: a, blockedId: b },
                    { blockerId: b, blockedId: a },
                ],
            },
        });
        return count > 0;
    }

    // ---- admin queue ----

    async adminList(
        actorId: string,
        limit: number,
        status?: string,
        cursor?: string,
    ) {
        const rows = await this.prisma.report.findMany({
            where: status ? { status } : {},
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: limit + 1,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
            select: reportSelect,
        });
        const hasMore = rows.length > limit;
        const items = rows.slice(0, limit);
        await this.prisma.auditLog.create({
            data: {
                actorId,
                actorType: "admin",
                action: "admin.reports.list",
                entityType: "report_queue",
                entityId: actorId,
                metadata: { resultCount: items.length, status: status ?? null },
            },
        });
        return {
            items,
            nextCursor: hasMore ? items[items.length - 1].id : null,
        };
    }

    async adminGet(actorId: string, id: string) {
        const report = await this.prisma.report.findUnique({
            where: { id },
            select: {
                ...reportSelect,
                product: {
                    select: {
                        id: true,
                        title: true,
                        description: true,
                        status: true,
                        sellerId: true,
                    },
                },
                reportedUser: {
                    select: { id: true, displayName: true, status: true },
                },
                reporter: { select: { id: true, displayName: true } },
            },
        });
        if (!report) throw new NotFoundException("Report not found");
        await this.prisma.auditLog.create({
            data: {
                actorId,
                actorType: "admin",
                action: "admin.report.view",
                entityType: "report",
                entityId: id,
            },
        });
        const chat = await this.chatEvidence(report);
        const text = [
            report.product
                ? `${report.product.title}\n${report.product.description}`
                : "",
            ...(chat?.messages
                .filter((m) => !report.messageId || m.id === report.messageId)
                .map((m) => m.body) ?? []),
        ].join("\n");
        return { ...report, chat, scamSignals: detectScamSignals(text) };
    }

    /**
     * Chat context for a report: who is in the thread, and the messages up to
     * (and including) the reported one, or the latest ones when the whole
     * thread was reported. Image object keys stay server-side.
     */
    private async chatEvidence(report: {
        conversationId?: string | null;
        messageId?: string | null;
    }) {
        if (!report.conversationId) return null;
        const conversation = await this.prisma.conversation.findUnique({
            where: { id: report.conversationId },
            select: {
                id: true,
                status: true,
                product: { select: { id: true, title: true } },
                buyer: { select: { id: true, displayName: true } },
                seller: { select: { id: true, displayName: true } },
            },
        });
        if (!conversation) return null;
        const anchor = report.messageId
            ? await this.prisma.message.findFirst({
                  where: {
                      id: report.messageId,
                      conversationId: conversation.id,
                  },
                  select: { id: true, createdAt: true },
              })
            : null;
        const rows = await this.prisma.message.findMany({
            where: {
                conversationId: conversation.id,
                ...(anchor ? { createdAt: { lte: anchor.createdAt } } : {}),
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: REPORT_CHAT_CONTEXT,
            select: {
                id: true,
                senderId: true,
                body: true,
                imageKeys: true,
                createdAt: true,
            },
        });
        return {
            ...conversation,
            reportedMessageFound: report.messageId ? !!anchor : null,
            messages: rows.reverse().map((row) => ({
                id: row.id,
                senderId: row.senderId,
                body: row.body,
                imageCount: row.imageKeys.length,
                createdAt: row.createdAt,
                reported: row.id === report.messageId,
            })),
        };
    }

    async assign(actorId: string, id: string) {
        return this.prisma.$transaction(async (tx) => {
            const updated = await tx.report.updateMany({
                where: { id, status: "open" },
                data: {
                    status: "in_review",
                    assignedToId: actorId,
                    updatedAt: new Date(),
                },
            });
            if (updated.count !== 1) await this.missingOrConflict(tx, id);
            await tx.auditLog.create({
                data: {
                    actorId,
                    actorType: "admin",
                    action: "admin.report.assign",
                    entityType: "report",
                    entityId: id,
                },
            });
            return { id, status: "in_review" };
        });
    }

    async resolve(actorId: string, id: string, input: ResolveReportInput) {
        const { result, notices } = await this.prisma.$transaction(async (tx) => {
            const kind = await tx.report.findUnique({
                where: { id },
                select: {
                    reasonCode: true,
                    orderId: true,
                    reporterId: true,
                    product: { select: { sellerId: true, title: true } },
                },
            });
            if (kind?.reasonCode === "order_dispute" && kind.orderId)
                throw new ConflictException(
                    "Tranh chấp đơn hàng cần được xử lý bằng resolve-dispute",
                );
            const now = new Date();
            const updated = await tx.report.updateMany({
                where: { id, status: { in: OPEN } },
                data: {
                    status: input.decision,
                    resolutionNote: input.note,
                    resolvedAt: now,
                    assignedToId: actorId,
                    updatedAt: now,
                },
            });
            if (updated.count !== 1) await this.missingOrConflict(tx, id);
            let productHidden = false;
            if (input.hideProduct) {
                const report = await tx.report.findUnique({
                    where: { id },
                    select: { productId: true },
                });
                if (report?.productId) {
                    await tx.product.update({
                        where: { id: report.productId },
                        data: { status: "hidden" },
                    });
                    productHidden = true;
                }
            }
            await tx.auditLog.create({
                data: {
                    actorId,
                    actorType: "admin",
                    action: "admin.report.resolve",
                    entityType: "report",
                    entityId: id,
                    metadata: { decision: input.decision, productHidden },
                },
            });
            const notices: Array<{ userId: string; title: string; body: string }> = [
                {
                    userId: kind!.reporterId,
                    title: "Báo cáo của bạn đã được xử lý",
                    body:
                        input.decision === "resolved"
                            ? "Cảm ơn bạn. Chúng tôi đã xử lý báo cáo và áp dụng biện pháp phù hợp."
                            : "Chúng tôi đã xem xét báo cáo và không thấy vi phạm cần xử lý.",
                },
            ];
            if (productHidden && kind?.product)
                notices.push({
                    userId: kind.product.sellerId,
                    title: "Tin đăng của bạn đã bị ẩn",
                    body: `Tin "${kind.product.title}" bị ẩn sau khi kiểm duyệt báo cáo.`,
                });
            return {
                result: { id, status: input.decision, productHidden },
                notices,
            };
        });
        for (const notice of notices)
            await this.notifications?.notify(notice.userId, "moderation", {
                title: notice.title,
                body: notice.body,
                href: "/account",
                reportId: id,
            });
        return result;
    }

    private async missingOrConflict(
        tx: { report: { findUnique: PrismaService["report"]["findUnique"] } },
        id: string,
    ): Promise<never> {
        const exists = await tx.report.findUnique({
            where: { id },
            select: { id: true },
        });
        if (!exists) throw new NotFoundException("Report not found");
        throw new ConflictException("Báo cáo không còn ở trạng thái phù hợp");
    }

    // ---- banned keywords (admin) ----

    async listKeywords(actorId: string) {
        const items = await this.prisma.bannedKeyword.findMany({
            orderBy: { keyword: "asc" },
            take: 1000,
            select: { id: true, keyword: true, createdAt: true },
        });
        await this.prisma.auditLog.create({
            data: {
                actorId,
                actorType: "admin",
                action: "admin.keywords.list",
                entityType: "banned_keyword_list",
                entityId: actorId,
            },
        });
        return { items };
    }

    async addKeyword(actorId: string, raw: string) {
        const keyword = KeywordFilterService.normalize(raw);
        if (keyword.length < 2)
            throw new BadRequestException("Từ khóa không hợp lệ");
        const existing = await this.prisma.bannedKeyword.findUnique({
            where: { keyword },
            select: { id: true },
        });
        if (existing) throw new ConflictException("Từ khóa đã tồn tại");
        const row = await this.prisma.bannedKeyword.create({
            data: { keyword },
            select: { id: true, keyword: true, createdAt: true },
        });
        await this.prisma.auditLog.create({
            data: {
                actorId,
                actorType: "admin",
                action: "admin.keyword.add",
                entityType: "banned_keyword",
                entityId: row.id,
                metadata: { keyword },
            },
        });
        this.keywords.invalidate();
        return row;
    }

    async removeKeyword(actorId: string, id: string) {
        const removed = await this.prisma.bannedKeyword.deleteMany({
            where: { id },
        });
        if (removed.count !== 1) throw new NotFoundException("Keyword not found");
        await this.prisma.auditLog.create({
            data: {
                actorId,
                actorType: "admin",
                action: "admin.keyword.remove",
                entityType: "banned_keyword",
                entityId: id,
            },
        });
        this.keywords.invalidate();
        return { id };
    }
}
