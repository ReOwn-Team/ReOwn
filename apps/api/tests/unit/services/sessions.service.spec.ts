import { UnauthorizedException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    jest,
} from "@jest/globals";
import { createHash } from "node:crypto";
import type { Prisma } from "../../../src/generated/prisma/client";
import type { SessionGrant } from "../../../src/models/session.model";
import { SessionEventsService } from "../../../src/redis/session-events.service";
import { PrismaService } from "../../../src/prisma/prisma.service";
import {
    REFRESH_TOKEN_TTL_SECONDS,
    SessionsService,
} from "../../../src/services/sessions.service";

const userId = "f47221b7-a23b-44bb-9c42-cfc153728910";
const familyId = "a0319d39-63f0-456b-8df1-40b9412af0ed";
const now = new Date("2026-10-27T12:00:00.000Z");
const expiresAt = new Date("2026-11-15T12:00:00.000Z");
const oldToken = "A".repeat(43);
const hash = (token: string) =>
    createHash("sha256").update(token).digest("hex");
const oldHash = hash(oldToken);
const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const malformedTokens = [
    "",
    "short",
    "A".repeat(42),
    "A".repeat(44),
    `${"A".repeat(42)}=`,
    `${"A".repeat(42)}+`,
    `${"A".repeat(42)}/`,
    `${oldToken}\n`,
    ` ${oldToken}`,
    undefined,
    null,
    123,
    {},
];

function activeSession() {
    return {
        id: familyId,
        userId,
        familyId,
        expiresAt,
        revokedAt: null as Date | null,
        lastUsedAt: null as Date | null,
        user: { status: "active" },
    };
}

type TransactionCallback = (tx: Prisma.TransactionClient) => Promise<unknown>;
const mockQuery = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();

describe("SessionsService", () => {
    let module: TestingModule;
    let service: SessionsService;
    let transactionEvents: string[];
    let transactionResults: unknown[];
    const tx = {
        $queryRaw: mockQuery(),
        session: {
            findUnique: mockQuery(),
            update: mockQuery(),
            create: mockQuery(),
            updateMany: mockQuery(),
            findFirst: mockQuery(),
            findMany: mockQuery(),
        },
    };
    const prisma = {
        session: {
            create: mockQuery(),
            deleteMany: mockQuery(),
            findUnique: mockQuery(),
            findFirst: mockQuery(),
        },
        $transaction:
            jest.fn<
                (
                    callback: TransactionCallback,
                    options?: unknown,
                ) => Promise<unknown>
            >(),
    };

    beforeEach(async () => {
        jest.resetAllMocks();
        jest.useFakeTimers().setSystemTime(now);
        transactionEvents = [];
        transactionResults = [];
        prisma.session.create.mockResolvedValue({ id: familyId });
        prisma.session.findUnique.mockResolvedValue({ familyId });
        prisma.session.findFirst.mockResolvedValue({ id: familyId });
        tx.$queryRaw.mockResolvedValue([]);
        tx.session.findUnique.mockResolvedValue(activeSession());
        tx.session.update.mockResolvedValue({});
        tx.session.create.mockResolvedValue({});
        tx.session.updateMany.mockResolvedValue({ count: 1 });
        tx.session.findFirst.mockResolvedValue({ id: "live" });
        prisma.session.deleteMany.mockResolvedValue({ count: 3 });
        delete process.env.REFRESH_TOKEN_REUSE_GRACE_SECONDS;
        prisma.$transaction.mockImplementation(async (callback) => {
            transactionEvents.push("begin");
            try {
                const result = await callback(
                    tx as unknown as Prisma.TransactionClient,
                );
                transactionResults.push(result);
                transactionEvents.push("commit");
                return result;
            } catch (error) {
                transactionEvents.push("rollback");
                throw error;
            }
        });
        module = await Test.createTestingModule({
            providers: [SessionsService, PrismaService],
        })
            .overrideProvider(PrismaService)
            .useValue(prisma)
            .compile();
        service = module.get(SessionsService);
    });

    afterEach(async () => {
        jest.useRealTimers();
        await module?.close();
    });

    function expectFamilyRevoked() {
        expect(tx.session.updateMany).toHaveBeenCalledWith({
            where: { familyId, revokedAt: null },
            data: { revokedAt: now },
        });
    }

    function expectParameterizedFamilyLock() {
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        const [strings, ...parameters] = tx.$queryRaw.mock.calls[0];
        expect((strings as TemplateStringsArray).join("?")).toBe(
            "SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))::text",
        );
        expect(parameters).toEqual([familyId]);
        expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
            isolationLevel: "ReadCommitted",
        });
    }

    describe("create", () => {
        it("creates a UUID root family and stores only the hash of a 32-byte base64url secret", async () => {
            const grant = await service.create(userId);

            expect(REFRESH_TOKEN_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
            expect(grant).toEqual({
                userId,
                familyId: expect.stringMatching(uuidPattern),
                refreshToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
                expiresAt: new Date(
                    now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000,
                ),
            });
            expect(Buffer.from(grant.refreshToken, "base64url")).toHaveLength(
                32,
            );
            expect(prisma.session.create).toHaveBeenCalledWith({
                data: {
                    id: grant.familyId,
                    familyId: grant.familyId,
                    userId,
                    refreshTokenHash: hash(grant.refreshToken),
                    expiresAt: grant.expiresAt,
                },
            });
            expect(
                JSON.stringify(prisma.session.create.mock.calls),
            ).not.toContain(grant.refreshToken);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("creates independent random families and tokens for separate logins", async () => {
            const first = await service.create(userId);
            const second = await service.create(userId);

            expect(second.familyId).not.toBe(first.familyId);
            expect(second.refreshToken).not.toBe(first.refreshToken);
        });

        it("does not return a grant if persistence fails", async () => {
            const error = new Error("Insert failed");
            prisma.session.create.mockRejectedValue(error);

            await expect(service.create(userId)).rejects.toBe(error);
        });
    });

    describe("rotate", () => {
        it.each(malformedTokens)(
            "rejects malformed token %p before any database access",
            async (rawToken) => {
                await expect(
                    service.rotate(rawToken as string),
                ).rejects.toBeInstanceOf(UnauthorizedException);

                expect(prisma.session.findUnique).not.toHaveBeenCalled();
                expect(prisma.$transaction).not.toHaveBeenCalled();
            },
        );

        it("returns the same generic 401 for unknown and malformed tokens", async () => {
            prisma.session.findUnique.mockResolvedValue(null);
            const unknownError = await service
                .rotate(oldToken)
                .catch((error: unknown) => error);
            const malformedError = await service
                .rotate("invalid")
                .catch((error: unknown) => error);

            expect(unknownError).toBeInstanceOf(UnauthorizedException);
            expect(
                (unknownError as UnauthorizedException).getResponse(),
            ).toEqual((malformedError as UnauthorizedException).getResponse());
            expect(prisma.session.findUnique).toHaveBeenCalledWith({
                where: { refreshTokenHash: oldHash },
                select: { familyId: true, userId: true },
            });
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("locks and re-reads the old hash, retains the revoked row and issues an absolute-expiry successor", async () => {
            const grant = await service.rotate(oldToken);

            expectParameterizedFamilyLock();
            expect(tx.session.findUnique).toHaveBeenCalledWith({
                where: { refreshTokenHash: oldHash },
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
            expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
                tx.session.findUnique.mock.invocationCallOrder[0],
            );
            expect(tx.session.update).toHaveBeenCalledWith({
                where: { id: familyId },
                data: { revokedAt: now, lastUsedAt: now },
            });
            expect(grant).toEqual({
                userId,
                familyId,
                expiresAt,
                refreshToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
            });
            expect(grant.refreshToken).not.toBe(oldToken);
            const { data } = tx.session.create.mock.calls[0][0] as {
                data: Prisma.SessionUncheckedCreateInput;
            };
            expect(data).toEqual({
                id: expect.stringMatching(uuidPattern),
                familyId,
                userId,
                expiresAt,
                refreshTokenHash: hash(grant.refreshToken),
            });
            expect(data.id).not.toBe(familyId);
            expect(data.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
            expect(data.refreshTokenHash).not.toBe(oldHash);
            expect(tx.session.update.mock.invocationCallOrder[0]).toBeLessThan(
                tx.session.create.mock.invocationCallOrder[0],
            );
            const calls = JSON.stringify([
                prisma.session.findUnique.mock.calls,
                tx.$queryRaw.mock.calls,
                tx.session.findUnique.mock.calls,
                tx.session.update.mock.calls,
                tx.session.create.mock.calls,
            ]);
            expect(calls).not.toContain(oldToken);
            expect(calls).not.toContain(grant.refreshToken);
            expect(tx.session.updateMany).not.toHaveBeenCalled();
            expect(transactionEvents).toEqual(["begin", "commit"]);
        });

        it("does not extend expiry even immediately before the absolute deadline", async () => {
            jest.setSystemTime(new Date(expiresAt.getTime() - 1));

            const grant = await service.rotate(oldToken);

            expect(grant.expiresAt).toEqual(expiresAt);
            expect(tx.session.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ expiresAt }),
            });
        });

        it.each([
            [
                "replay",
                {
                    ...activeSession(),
                    revokedAt: new Date(now.getTime() - 1000),
                },
            ],
            [
                "expired",
                { ...activeSession(), expiresAt: new Date(now.getTime() - 1) },
            ],
            ["expiry boundary", { ...activeSession(), expiresAt: now }],
            [
                "inactive user",
                { ...activeSession(), user: { status: "inactive" } },
            ],
            ["locked user", { ...activeSession(), user: { status: "locked" } }],
            ["deleted token row", null],
            [
                "changed family",
                {
                    ...activeSession(),
                    familyId: "b0319d39-63f0-456b-8df1-40b9412af0ed",
                },
            ],
        ])(
            "commits family revocation before returning 401 for %s",
            async (_label, session) => {
                tx.session.findUnique.mockResolvedValue(session);

                await expect(service.rotate(oldToken)).rejects.toBeInstanceOf(
                    UnauthorizedException,
                );

                expectParameterizedFamilyLock();
                expectFamilyRevoked();
                expect(transactionResults).toEqual([null]);
                expect(transactionEvents).toEqual(["begin", "commit"]);
                expect(tx.session.create).not.toHaveBeenCalled();
                expect(tx.session.update).not.toHaveBeenCalled();
            },
        );

        describe("reuse grace window", () => {
            const rotated = (ageMs: number) => ({
                ...activeSession(),
                revokedAt: new Date(now.getTime() - ageMs),
                lastUsedAt: new Date(now.getTime() - ageMs),
            });

            it("issues a fresh token without revoking the family when a just-rotated token is reused", async () => {
                tx.session.findUnique.mockResolvedValue(rotated(2000));

                const grant = await service.rotate(oldToken);

                expect(grant.familyId).toBe(familyId);
                expect(grant.refreshToken).not.toBe(oldToken);
                expect(tx.session.updateMany).not.toHaveBeenCalled();
                expect(tx.session.update).not.toHaveBeenCalled();
                expect(tx.session.create).toHaveBeenCalledTimes(1);
                expect(tx.session.findFirst).toHaveBeenCalledWith({
                    where: {
                        familyId,
                        revokedAt: null,
                        expiresAt: { gt: now },
                    },
                    select: { id: true },
                });
                expect(transactionEvents).toEqual(["begin", "commit"]);
            });

            it("still accepts reuse exactly at the grace boundary", async () => {
                tx.session.findUnique.mockResolvedValue(rotated(10_000));

                await expect(service.rotate(oldToken)).resolves.toMatchObject({
                    familyId,
                });
                expect(tx.session.updateMany).not.toHaveBeenCalled();
            });

            it("revokes the family when reuse happens after the grace window", async () => {
                tx.session.findUnique.mockResolvedValue(rotated(10_001));

                await expect(service.rotate(oldToken)).rejects.toBeInstanceOf(
                    UnauthorizedException,
                );

                expectFamilyRevoked();
                expect(tx.session.create).not.toHaveBeenCalled();
            });

            it("honours REFRESH_TOKEN_REUSE_GRACE_SECONDS", async () => {
                process.env.REFRESH_TOKEN_REUSE_GRACE_SECONDS = "60";
                tx.session.findUnique.mockResolvedValue(rotated(30_000));
                await expect(service.rotate(oldToken)).resolves.toMatchObject({
                    familyId,
                });

                process.env.REFRESH_TOKEN_REUSE_GRACE_SECONDS = "0";
                await expect(service.rotate(oldToken)).rejects.toBeInstanceOf(
                    UnauthorizedException,
                );
                expectFamilyRevoked();
            });

            it("does not forgive a token revoked by logout or replay (no lastUsedAt)", async () => {
                tx.session.findUnique.mockResolvedValue({
                    ...activeSession(),
                    revokedAt: new Date(now.getTime() - 1000),
                    lastUsedAt: null,
                });

                await expect(service.rotate(oldToken)).rejects.toBeInstanceOf(
                    UnauthorizedException,
                );
                expectFamilyRevoked();
            });

            it("does not forgive reuse when the family has no live successor", async () => {
                tx.session.findUnique.mockResolvedValue(rotated(1000));
                tx.session.findFirst.mockResolvedValue(null);

                await expect(service.rotate(oldToken)).rejects.toBeInstanceOf(
                    UnauthorizedException,
                );
                expectFamilyRevoked();
                expect(tx.session.create).not.toHaveBeenCalled();
            });
        });

        it("rejects the transaction callback when successor insertion fails, rather than committing old-token revocation", async () => {
            const error = new Error("Successor insert failed");
            tx.session.create.mockRejectedValue(error);

            await expect(service.rotate(oldToken)).rejects.toBe(error);

            expect(tx.session.update).toHaveBeenCalledTimes(1);
            expect(transactionResults).toEqual([]);
            expect(transactionEvents).toEqual(["begin", "rollback"]);
        });

        it("never inserts a successor if revoking the previous token fails", async () => {
            const error = new Error("Update failed");
            tx.session.update.mockRejectedValue(error);

            await expect(service.rotate(oldToken)).rejects.toBe(error);

            expect(tx.session.create).not.toHaveBeenCalled();
            expect(transactionEvents).toEqual(["begin", "rollback"]);
        });

        it("never reads or changes family rows if acquiring the lock fails", async () => {
            const error = new Error("Lock failed");
            tx.$queryRaw.mockRejectedValue(error);

            await expect(service.rotate(oldToken)).rejects.toBe(error);

            expect(tx.session.findUnique).not.toHaveBeenCalled();
            expect(tx.session.update).not.toHaveBeenCalled();
            expect(tx.session.create).not.toHaveBeenCalled();
            expect(tx.session.updateMany).not.toHaveBeenCalled();
            expect(transactionEvents).toEqual(["begin", "rollback"]);
        });

        it("does not mask failed replay revocation as a committed 401", async () => {
            const error = new Error("Family revocation failed");
            tx.session.findUnique.mockResolvedValue({
                ...activeSession(),
                revokedAt: now,
            });
            tx.session.updateMany.mockRejectedValue(error);

            await expect(service.rotate(oldToken)).rejects.toBe(error);

            expect(transactionEvents).toEqual(["begin", "rollback"]);
        });
    });

    describe("revoke", () => {
        it.each(malformedTokens)(
            "treats malformed logout token %p as a no-op without database access",
            async (rawToken) => {
                await expect(
                    service.revoke(rawToken as string),
                ).resolves.toBeUndefined();

                expect(prisma.session.findUnique).not.toHaveBeenCalled();
                expect(prisma.$transaction).not.toHaveBeenCalled();
            },
        );

        it("treats unknown tokens as an idempotent no-op", async () => {
            prisma.session.findUnique.mockResolvedValue(null);

            await expect(service.revoke(oldToken)).resolves.toBeUndefined();

            expect(prisma.session.findUnique).toHaveBeenCalledWith({
                where: { refreshTokenHash: oldHash },
                select: { familyId: true, userId: true },
            });
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.session.create).not.toHaveBeenCalled();
        });

        it("uses an old token's family to revoke all live successors under the same lock without minting", async () => {
            await expect(service.revoke(oldToken)).resolves.toBeUndefined();

            expectParameterizedFamilyLock();
            expectFamilyRevoked();
            expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
                tx.session.updateMany.mock.invocationCallOrder[0],
            );
            expect(transactionEvents).toEqual(["begin", "commit"]);
            expect(tx.session.create).not.toHaveBeenCalled();
            expect(prisma.session.create).not.toHaveBeenCalled();
            expect(
                JSON.stringify(prisma.session.findUnique.mock.calls),
            ).not.toContain(oldToken);
        });

        it("succeeds repeatedly even when no family rows remain live", async () => {
            tx.session.updateMany.mockResolvedValue({ count: 0 });

            await service.revoke(oldToken);
            await expect(service.revoke(oldToken)).resolves.toBeUndefined();

            expect(tx.session.updateMany).toHaveBeenCalledTimes(2);
            expect(tx.session.create).not.toHaveBeenCalled();
        });

        it("propagates persistence failures rather than pretending logout succeeded", async () => {
            const error = new Error("Revoke failed");
            tx.session.updateMany.mockRejectedValue(error);

            await expect(service.revoke(oldToken)).rejects.toBe(error);

            expect(transactionEvents).toEqual(["begin", "rollback"]);
        });
    });

    describe("revokeAllForUser", () => {
        it("locks every live family (deduplicated, sorted) before revoking, skipping the kept family", async () => {
            tx.session.findMany.mockResolvedValue([
                { familyId: "f-b" },
                { familyId: "f-a" },
                { familyId: "f-b" },
            ]);
            tx.session.updateMany.mockResolvedValue({ count: 3 });

            await expect(
                service.revokeAllForUser(
                    userId,
                    "keep",
                    tx as unknown as Prisma.TransactionClient,
                ),
            ).resolves.toBe(3);

            const scope = {
                userId,
                revokedAt: null,
                familyId: { not: "keep" },
            };
            expect(tx.session.findMany).toHaveBeenCalledWith({
                where: scope,
                select: { familyId: true },
                distinct: ["familyId"],
            });
            expect(
                tx.$queryRaw.mock.calls.map(([, lockedFamily]) => lockedFamily),
            ).toEqual(["f-a", "f-b"]);
            expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
                tx.session.updateMany.mock.invocationCallOrder[0],
            );
            expect(tx.session.updateMany).toHaveBeenCalledWith({
                where: scope,
                data: { revokedAt: now },
            });
            // Runs inside the caller's transaction, never a separate one.
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("opens its own READ COMMITTED transaction when no client is given, so the locks are held", async () => {
            tx.session.findMany.mockResolvedValue([{ familyId }]);

            await service.revokeAllForUser(userId);

            expect(prisma.$transaction).toHaveBeenCalledWith(
                expect.any(Function),
                { isolationLevel: "ReadCommitted" },
            );
            expect(tx.session.updateMany).toHaveBeenCalledWith({
                where: { userId, revokedAt: null },
                data: { revokedAt: now },
            });
            expect(transactionEvents).toEqual(["begin", "commit"]);
        });
    });

    describe("rotate racing revokeAllForUser (simulated READ COMMITTED + advisory locks, not a PostgreSQL integration test)", () => {
        type Row = {
            id: string;
            userId: string;
            familyId: string;
            refreshTokenHash: string;
            expiresAt: Date;
            revokedAt: Date | null;
            lastUsedAt: Date | null;
        };
        type Where = {
            id?: string;
            userId?: string;
            familyId?: string | { not: string };
            revokedAt?: null;
            refreshTokenHash?: string;
            expiresAt?: { gt: Date };
        };
        const matches = (row: Row, where: Where) =>
            (where.id === undefined || row.id === where.id) &&
            (where.userId === undefined || row.userId === where.userId) &&
            (where.refreshTokenHash === undefined ||
                row.refreshTokenHash === where.refreshTokenHash) &&
            (where.revokedAt === undefined || row.revokedAt === null) &&
            (where.expiresAt === undefined ||
                row.expiresAt > where.expiresAt.gt) &&
            (where.familyId === undefined ||
                (typeof where.familyId === "string"
                    ? row.familyId === where.familyId
                    : row.familyId !== where.familyId.not));
        const flush = async () => {
            for (let i = 0; i < 50; i += 1) await Promise.resolve();
        };
        const deferred = () => {
            let resolve!: () => void;
            const promise = new Promise<void>((r) => (resolve = r));
            return { promise, resolve };
        };

        let committed: Map<string, Row>;
        let commits: number;
        let hooks: {
            beforeRead?: Promise<void>;
            beforeUpdateMany?: Promise<void>;
        };

        beforeEach(() => {
            committed = new Map([
                [
                    familyId,
                    {
                        id: familyId,
                        userId,
                        familyId,
                        refreshTokenHash: oldHash,
                        expiresAt,
                        revokedAt: null,
                        lastUsedAt: null,
                    },
                ],
            ]);
            commits = 0;
            hooks = {};
            const locks = new Map<string, Promise<void>>();
            prisma.session.findUnique.mockImplementation(async (args) => {
                const { where } = args as { where: Where };
                const row = [...committed.values()].find((r) =>
                    matches(r, where),
                );
                return row ? { familyId: row.familyId } : null;
            });
            prisma.session.findFirst.mockImplementation(async (args) => {
                const { where } = args as { where: Where };
                const row = [...committed.values()].find((r) =>
                    matches(r, where),
                );
                return row ? { id: row.id } : null;
            });
            prisma.$transaction.mockImplementation(async (callback) => {
                // Uncommitted writes stay private to the transaction, as in
                // READ COMMITTED; each statement reads the latest commits.
                const pending = new Map<string, Row>();
                const held: Array<() => void> = [];
                const view = () => {
                    const rows = new Map(committed);
                    for (const [id, row] of pending) rows.set(id, row);
                    return [...rows.values()];
                };
                const client = {
                    $queryRaw: async (
                        _strings: TemplateStringsArray,
                        lockedFamily: string,
                    ) => {
                        const previous =
                            locks.get(lockedFamily) ?? Promise.resolve();
                        const mine = deferred();
                        locks.set(
                            lockedFamily,
                            previous.then(() => mine.promise),
                        );
                        await previous;
                        held.push(mine.resolve);
                        return [];
                    },
                    session: {
                        findUnique: async ({ where }: { where: Where }) => {
                            await hooks.beforeRead;
                            const row = view().find((r) => matches(r, where));
                            return row
                                ? { ...row, user: { status: "active" } }
                                : null;
                        },
                        findFirst: async ({ where }: { where: Where }) => {
                            const row = view().find((r) => matches(r, where));
                            return row ? { id: row.id } : null;
                        },
                        findMany: async ({ where }: { where: Where }) =>
                            view()
                                .filter((r) => matches(r, where))
                                .map((r) => ({ familyId: r.familyId })),
                        update: async ({
                            where,
                            data,
                        }: {
                            where: Where;
                            data: Partial<Row>;
                        }) => {
                            const row = view().find((r) => matches(r, where))!;
                            pending.set(row.id, { ...row, ...data });
                            return {};
                        },
                        create: async ({ data }: { data: Row }) => {
                            pending.set(data.id, {
                                ...data,
                                revokedAt: null,
                                lastUsedAt: null,
                            });
                            return {};
                        },
                        updateMany: async ({
                            where,
                            data,
                        }: {
                            where: Where;
                            data: Partial<Row>;
                        }) => {
                            await hooks.beforeUpdateMany;
                            let count = 0;
                            for (const row of view()) {
                                if (matches(row, where)) {
                                    pending.set(row.id, { ...row, ...data });
                                    count += 1;
                                }
                            }
                            return { count };
                        },
                    },
                };
                try {
                    const result = await callback(
                        client as unknown as Prisma.TransactionClient,
                    );
                    for (const [id, row] of pending) committed.set(id, row);
                    commits += 1;
                    return result;
                } finally {
                    held.forEach((release) => release());
                }
            });
        });

        it("revokes the successor minted by a rotation that was already in flight", async () => {
            const gate = deferred();
            hooks.beforeRead = gate.promise;

            const rotation = service.rotate(oldToken);
            await flush();
            const revocation = service.revokeAllForUser(userId);
            await flush();
            // Revocation must wait for the rotation's family lock.
            expect(commits).toBe(0);

            gate.resolve();
            const [grant] = await Promise.all([rotation, revocation]);

            expect(commits).toBe(2);
            expect(committed.size).toBe(2);
            const successor = [...committed.values()].find(
                (row) => row.refreshTokenHash === hash(grant.refreshToken),
            );
            expect(successor?.revokedAt).toEqual(now);
            expect(
                [...committed.values()].every((row) => row.revokedAt !== null),
            ).toBe(true);
            await expect(service.rotate(grant.refreshToken)).rejects.toBeInstanceOf(
                UnauthorizedException,
            );
            await expect(
                service.assertActive(userId, familyId),
            ).rejects.toBeInstanceOf(UnauthorizedException);
        });

        it("refuses a rotation that queued behind the revocation and mints nothing", async () => {
            const gate = deferred();
            hooks.beforeUpdateMany = gate.promise;

            const revocation = service.revokeAllForUser(userId);
            await flush();
            const rotation = service.rotate(oldToken);
            await flush();
            expect(commits).toBe(0);

            gate.resolve();
            const [rotated] = await Promise.allSettled([rotation, revocation]);

            expect(rotated).toMatchObject({
                status: "rejected",
                reason: expect.any(UnauthorizedException),
            });
            expect(committed.size).toBe(1);
            expect(committed.get(familyId)?.revokedAt).toEqual(now);
        });

        it("leaves the kept family (password change) free to rotate", async () => {
            await expect(
                service.revokeAllForUser(userId, familyId),
            ).resolves.toBe(0);
            await expect(service.rotate(oldToken)).resolves.toMatchObject({
                familyId,
            });
        });
    });

    describe("cleanupExpired", () => {
        it("deletes sessions expired or revoked before the retention cutoff", async () => {
            await expect(service.cleanupExpired(now, 3600)).resolves.toBe(3);

            const cutoff = new Date(now.getTime() - 3600 * 1000);
            expect(prisma.session.deleteMany).toHaveBeenCalledWith({
                where: {
                    OR: [
                        { expiresAt: { lt: cutoff } },
                        { revokedAt: { lt: cutoff } },
                    ],
                },
            });
        });

        it("uses the default retention when none is given", async () => {
            await service.cleanupExpired(now);

            const cutoff = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
            expect(prisma.session.deleteMany).toHaveBeenCalledWith({
                where: {
                    OR: [
                        { expiresAt: { lt: cutoff } },
                        { revokedAt: { lt: cutoff } },
                    ],
                },
            });
        });
    });

    describe("assertActive", () => {
        it("requires a matching user and family with an unrevoked, strictly unexpired row", async () => {
            await expect(
                service.assertActive(userId, familyId),
            ).resolves.toBeUndefined();

            expect(prisma.session.findFirst).toHaveBeenCalledWith({
                where: {
                    userId,
                    familyId,
                    revokedAt: null,
                    expiresAt: { gt: now },
                },
                select: { id: true },
            });
        });

        it("returns 401 when no active matching family exists", async () => {
            prisma.session.findFirst.mockResolvedValue(null);

            await expect(
                service.assertActive(userId, familyId),
            ).rejects.toBeInstanceOf(UnauthorizedException);
        });
    });

    it("fails closed for duplicate refreshes serialized by a simulated family lock (not a PostgreSQL integration test)", async () => {
        const rows = new Map([[oldHash, activeSession()]]);
        let lockQueue = Promise.resolve();
        let successorCount = 0;
        const lockEvents: string[] = [];
        prisma.$transaction.mockImplementation(async (callback) => {
            let release: (() => void) | undefined;
            const client = {
                $queryRaw: async (
                    _strings: TemplateStringsArray,
                    lockedFamilyId: string,
                ) => {
                    expect(lockedFamilyId).toBe(familyId);
                    const previous = lockQueue;
                    lockQueue = new Promise<void>((resolve) => {
                        release = resolve;
                    });
                    await previous;
                    lockEvents.push("acquired");
                    return [];
                },
                session: {
                    findUnique: async ({
                        where,
                    }: {
                        where: { refreshTokenHash: string };
                    }) => {
                        lockEvents.push("read");
                        const row = rows.get(where.refreshTokenHash);
                        return row ? { ...row } : null;
                    },
                    update: async ({
                        where,
                        data,
                    }: {
                        where: { id: string };
                        data: { revokedAt: Date };
                    }) => {
                        const row = [...rows.values()].find(
                            (candidate) => candidate.id === where.id,
                        )!;
                        row.revokedAt = data.revokedAt;
                        return row;
                    },
                    create: async ({
                        data,
                    }: {
                        data: {
                            id: string;
                            familyId: string;
                            userId: string;
                            expiresAt: Date;
                            refreshTokenHash: string;
                        };
                    }) => {
                        const { refreshTokenHash, ...fields } = data;
                        const row = {
                            ...fields,
                            revokedAt: null,
                            lastUsedAt: null,
                            user: { status: "active" },
                        };
                        rows.set(refreshTokenHash, row);
                        successorCount += 1;
                        return row;
                    },
                    updateMany: async ({
                        where,
                        data,
                    }: {
                        where: { familyId: string };
                        data: { revokedAt: Date };
                    }) => {
                        for (const row of rows.values()) {
                            if (
                                row.familyId === where.familyId &&
                                row.revokedAt === null
                            ) {
                                row.revokedAt = data.revokedAt;
                            }
                        }
                        return { count: 1 };
                    },
                },
            };
            try {
                return await callback(
                    client as unknown as Prisma.TransactionClient,
                );
            } finally {
                lockEvents.push("released");
                release?.();
            }
        });
        prisma.session.findFirst.mockImplementation(async () => {
            const live = [...rows.values()].find(
                (row) => row.revokedAt === null,
            );
            return live ? { id: live.id } : null;
        });

        const results = await Promise.allSettled([
            service.rotate(oldToken),
            service.rotate(oldToken),
        ]);

        expect(results[0].status).toBe("fulfilled");
        expect(results[1]).toMatchObject({
            status: "rejected",
            reason: expect.any(UnauthorizedException),
        });
        expect(lockEvents).toEqual([
            "acquired",
            "read",
            "released",
            "acquired",
            "read",
            "released",
        ]);
        expect(successorCount).toBe(1);
        expect(rows.size).toBe(2);
        expect(rows.get(oldHash)?.revokedAt).toEqual(now);
        const first = (results[0] as PromiseFulfilledResult<SessionGrant>)
            .value;
        expect(rows.get(hash(first.refreshToken))?.revokedAt).toEqual(now);
        await expect(
            service.assertActive(userId, familyId),
        ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    describe("session events", () => {
        let published: unknown[];
        let observed: SessionsService;

        beforeEach(() => {
            published = [];
            prisma.session.findUnique.mockResolvedValue({ familyId, userId });
            tx.session.findMany.mockResolvedValue([{ familyId }]);
            observed = new SessionsService(
                prisma as unknown as PrismaService,
                {
                    publish: (event: object) => {
                        published.push(event);
                        transactionEvents.push("publish");
                    },
                } as unknown as SessionEventsService,
            );
        });

        const token = "a".repeat(43);

        it("announces a revoked family after the commit", async () => {
            await observed.revoke(token);
            expect(published).toEqual([{ userId, familyId }]);
            expect(transactionEvents).toEqual(["begin", "commit", "publish"]);
        });

        it("announces a family revoked while rotating, and nothing on success", async () => {
            await observed.rotate(token);
            expect(published).toEqual([]);
            tx.session.findUnique.mockResolvedValue(null);
            await expect(observed.rotate(token)).rejects.toThrow();
            expect(published).toEqual([{ userId, familyId }]);
        });

        it("announces revokeAllForUser only when it owns the transaction", async () => {
            await observed.revokeAllForUser(userId, "keep");
            expect(published).toEqual([{ userId, keepFamilyId: "keep" }]);
            await observed.revokeAllForUser(
                userId,
                undefined,
                tx as unknown as Prisma.TransactionClient,
            );
            expect(published).toHaveLength(1);
        });

        it("stays silent when the transaction fails", async () => {
            tx.session.updateMany.mockRejectedValue(new Error("db"));
            await expect(observed.revoke(token)).rejects.toThrow("db");
            expect(published).toEqual([]);
        });
    });
});

