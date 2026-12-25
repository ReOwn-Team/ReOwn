import {
    Injectable,
    Logger,
    OnApplicationBootstrap,
    OnModuleDestroy,
    Optional,
    UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import {
    REFRESH_TOKEN_TTL_SECONDS,
    type SessionGrant,
} from "../models/session.model";
import { ACTIVE_USER_STATUS } from "../models/user.model";
import { PrismaService } from "../prisma/prisma.service";
import { SessionEventsService } from "../redis/session-events.service";

export {
    REFRESH_TOKEN_TTL_SECONDS,
    type SessionGrant,
} from "../models/session.model";

const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_REFRESH_REUSE_GRACE_SECONDS = 10;
export const DEFAULT_SESSION_CLEANUP_INTERVAL_SECONDS = 60 * 60;
export const DEFAULT_SESSION_RETENTION_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class SessionsService
    implements OnApplicationBootstrap, OnModuleDestroy
{
    private readonly logger = new Logger(SessionsService.name);
    private cleanupTimer?: NodeJS.Timeout;

    constructor(
        private readonly prisma: PrismaService,
        @Optional() private readonly events?: SessionEventsService,
    ) {}

    onApplicationBootstrap(): void {
        // Set SESSION_CLEANUP_INTERVAL_SECONDS=0 to disable the in-process job.
        const intervalMs =
            this.envSeconds(
                "SESSION_CLEANUP_INTERVAL_SECONDS",
                DEFAULT_SESSION_CLEANUP_INTERVAL_SECONDS,
            ) * 1000;
        if (intervalMs <= 0) {
            return;
        }
        const run = () => {
            this.cleanupExpired().then(
                (count) => {
                    if (count > 0) {
                        this.logger.log(`Removed ${count} stale sessions`);
                    }
                },
                (error: unknown) =>
                    this.logger.error(
                        "Session cleanup failed",
                        error instanceof Error ? error.stack : String(error),
                    ),
            );
        };
        this.cleanupTimer = setInterval(run, intervalMs);
        this.cleanupTimer.unref();
        run();
    }

    onModuleDestroy(): void {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = undefined;
        }
    }

    async create(
        userId: string,
        database: Pick<Prisma.TransactionClient, "session"> = this.prisma,
    ): Promise<SessionGrant> {
        const familyId = randomUUID();
        const refreshToken = randomBytes(32).toString("base64url");
        const expiresAt = new Date(
            Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000,
        );

        await database.session.create({
            data: {
                id: familyId,
                familyId,
                userId,
                refreshTokenHash: this.hash(refreshToken),
                expiresAt,
            },
        });

        return { userId, familyId, refreshToken, expiresAt };
    }

    async rotate(rawToken: string): Promise<SessionGrant> {
        if (!this.isWellFormed(rawToken)) {
            throw new UnauthorizedException();
        }

        const refreshTokenHash = this.hash(rawToken);
        const existing = await this.prisma.session.findUnique({
            where: { refreshTokenHash },
            select: { familyId: true, userId: true },
        });
        if (!existing) {
            throw new UnauthorizedException();
        }

        const grant = await this.prisma.$transaction(
            async (tx) => {
                await this.lockFamily(tx, existing.familyId);
                const session = await tx.session.findUnique({
                    where: { refreshTokenHash },
                    select: {
                        id: true,
                        userId: true,
                        familyId: true,
                        expiresAt: true,
                        revokedAt: true,
                        lastUsedAt: true,
                        user: { select: { status: true } },
                    },
                });
                const now = new Date();

                if (
                    !session ||
                    session.familyId !== existing.familyId ||
                    session.expiresAt <= now ||
                    session.user.status !== ACTIVE_USER_STATUS
                ) {
                    await this.revokeFamily(tx, existing.familyId, now);
                    // Returning allows replay revocation to commit before the 401 is thrown.
                    return null;
                }

                if (session.revokedAt !== null) {
                    // A token that was just rotated may be legitimately retried
                    // (lost response, parallel tabs). Within the grace window and
                    // while the family still has a live successor, issue another
                    // live token instead of treating it as theft.
                    if (!(await this.isWithinReuseGrace(tx, session, now))) {
                        await this.revokeFamily(tx, existing.familyId, now);
                        return null;
                    }
                    return this.issueSuccessor(tx, session);
                }

                await tx.session.update({
                    where: { id: session.id },
                    data: { revokedAt: now, lastUsedAt: now },
                });
                return this.issueSuccessor(tx, session);
            },
            { isolationLevel: "ReadCommitted" },
        );

        if (!grant) {
            // The transaction committed the family revocation.
            this.events?.publish({
                userId: existing.userId,
                familyId: existing.familyId,
            });
            throw new UnauthorizedException();
        }
        return grant;
    }

    /**
     * Deletes sessions that expired, or were revoked, longer ago than the
     * retention period. Retention keeps recently rotated rows around so reuse
     * detection and the grace window keep working.
     */
    async cleanupExpired(
        now: Date = new Date(),
        retentionSeconds = this.retentionSeconds(),
    ): Promise<number> {
        const cutoff = new Date(now.getTime() - retentionSeconds * 1000);
        const result = await this.prisma.session.deleteMany({
            where: {
                OR: [
                    { expiresAt: { lt: cutoff } },
                    { revokedAt: { lt: cutoff } },
                ],
            },
        });
        return result.count;
    }

    async revoke(rawToken: string): Promise<void> {
        if (!this.isWellFormed(rawToken)) {
            return;
        }

        const existing = await this.prisma.session.findUnique({
            where: { refreshTokenHash: this.hash(rawToken) },
            select: { familyId: true, userId: true },
        });
        if (!existing) {
            return;
        }

        await this.prisma.$transaction(
            async (tx) => {
                await this.lockFamily(tx, existing.familyId);
                await this.revokeFamily(tx, existing.familyId, new Date());
            },
            { isolationLevel: "ReadCommitted" },
        );
        this.events?.publish({
            userId: existing.userId,
            familyId: existing.familyId,
        });
    }

    /**
     * Revokes every live session family of a user, optionally keeping one
     * (the caller's own). Used after password change/reset. Pass the
     * transaction client so the revocation commits atomically with the
     * password update. Rows already revoked keep their original timestamp.
     * A caller that passes its own transaction must publish the session event
     * itself after that transaction commits.
     *
     * Concurrency: `rotate` mints a successor while holding its family's
     * advisory lock. A plain `updateMany` here could run while such a rotation
     * is in flight; under READ COMMITTED it would not see the successor row
     * inserted by the uncommitted rotation, so a fresh refresh token would
     * outlive the password change. To close that window we take the same
     * family locks (sorted, to avoid lock-order deadlocks) before revoking,
     * which serialises with every rotation of the affected families:
     *  - a rotation that got the lock first commits its successor, and the
     *    `updateMany` below (a new statement, so a new snapshot) revokes it;
     *  - a rotation that waits re-reads its row after we commit, finds it
     *    revoked without `lastUsedAt` and fails closed.
     * Families with no live row are not locked: a rotation there can only
     * succeed through the reuse grace path, which needs a live successor.
     */
    async revokeAllForUser(
        userId: string,
        keepFamilyId?: string,
        database?: Pick<Prisma.TransactionClient, "session" | "$queryRaw">,
    ): Promise<number> {
        if (!database) {
            // Advisory xact locks only hold inside a transaction.
            const count = await this.prisma.$transaction(
                (tx) => this.revokeAllForUser(userId, keepFamilyId, tx),
                { isolationLevel: "ReadCommitted" },
            );
            this.events?.publish({ userId, keepFamilyId });
            return count;
        }
        const scope = {
            userId,
            revokedAt: null,
            ...(keepFamilyId ? { familyId: { not: keepFamilyId } } : {}),
        };
        const live = await database.session.findMany({
            where: scope,
            select: { familyId: true },
            distinct: ["familyId"],
        });
        const families = [...new Set(live.map((row) => row.familyId))].sort();
        for (const familyId of families) {
            await this.lockFamily(database, familyId);
        }
        const result = await database.session.updateMany({
            where: scope,
            data: { revokedAt: new Date() },
        });
        return result.count;
    }

    async assertActive(userId: string, familyId: string): Promise<void> {
        const session = await this.prisma.session.findFirst({
            where: {
                familyId,
                userId,
                revokedAt: null,
                expiresAt: { gt: new Date() },
            },
            select: { id: true },
        });
        if (!session) {
            throw new UnauthorizedException();
        }
    }

    private reuseGraceMs(): number {
        return (
            this.envSeconds(
                "REFRESH_TOKEN_REUSE_GRACE_SECONDS",
                DEFAULT_REFRESH_REUSE_GRACE_SECONDS,
            ) * 1000
        );
    }

    private retentionSeconds(): number {
        return this.envSeconds(
            "SESSION_CLEANUP_RETENTION_SECONDS",
            DEFAULT_SESSION_RETENTION_SECONDS,
        );
    }

    private envSeconds(name: string, fallback: number): number {
        const raw = process.env[name];
        if (raw === undefined || raw.trim() === "") {
            return fallback;
        }
        const value = Number(raw);
        return Number.isFinite(value) && value >= 0 ? value : fallback;
    }

    private async isWithinReuseGrace(
        tx: Prisma.TransactionClient,
        session: { familyId: string; revokedAt: Date | null; lastUsedAt: Date | null },
        now: Date,
    ): Promise<boolean> {
        const graceMs = this.reuseGraceMs();
        // Only rows revoked by rotation carry lastUsedAt; family revocation
        // (logout, replay) never sets it and must never be forgiven.
        if (
            graceMs <= 0 ||
            session.revokedAt === null ||
            session.lastUsedAt === null ||
            now.getTime() - session.revokedAt.getTime() > graceMs
        ) {
            return false;
        }
        const live = await tx.session.findFirst({
            where: {
                familyId: session.familyId,
                revokedAt: null,
                expiresAt: { gt: now },
            },
            select: { id: true },
        });
        return live !== null;
    }

    private async issueSuccessor(
        tx: Prisma.TransactionClient,
        session: { userId: string; familyId: string; expiresAt: Date },
    ): Promise<SessionGrant> {
        const refreshToken = randomBytes(32).toString("base64url");
        await tx.session.create({
            data: {
                id: randomUUID(),
                familyId: session.familyId,
                userId: session.userId,
                refreshTokenHash: this.hash(refreshToken),
                expiresAt: session.expiresAt,
            },
        });
        return {
            userId: session.userId,
            familyId: session.familyId,
            refreshToken,
            expiresAt: session.expiresAt,
        };
    }

    private isWellFormed(rawToken: string): boolean {
        return (
            typeof rawToken === "string" &&
            rawToken.length === 43 &&
            REFRESH_TOKEN_PATTERN.test(rawToken)
        );
    }

    private hash(rawToken: string): string {
        return createHash("sha256").update(rawToken).digest("hex");
    }

    private async lockFamily(
        tx: Pick<Prisma.TransactionClient, "$queryRaw">,
        familyId: string,
    ): Promise<void> {
        // Cast PostgreSQL's void result so Prisma can deserialize the raw query result.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${familyId}::text, 0))::text`;
    }

    private async revokeFamily(
        tx: Prisma.TransactionClient,
        familyId: string,
        now: Date,
    ): Promise<void> {
        await tx.session.updateMany({
            where: { familyId, revokedAt: null },
            data: { revokedAt: now },
        });
    }
}
