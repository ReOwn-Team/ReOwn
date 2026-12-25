import { afterEach, describe, expect, it, jest } from "@jest/globals";
import {
    AccountErasureJob,
    eraseSentMessages,
    reportEvidenceRetentionDays,
} from "../../../src/maintenance/account-erasure.job";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mock = (impl: (...a: any[]) => any) => jest.fn<(...a: any[]) => any>(impl);
const now = new Date("2027-04-01T00:00:00Z");

function transaction(reports: unknown[] = [], messages: unknown[] = []) {
    return {
        $queryRaw: mock(async () => []),
        report: {
            findMany: mock(async () => reports),
            count: mock(async () => 0),
        },
        message: {
            findMany: mock(async () => messages),
            updateMany: mock(async () => ({})),
        },
        storageDeletion: { createMany: mock(async () => ({})) },
        kycSubmission: {
            findMany: mock(async () => [{ id: "k1" }]),
            updateMany: mock(async () => ({})),
        },
        kycAsset: { deleteMany: mock(async () => ({})) },
        user: { update: mock(async () => ({})) },
        auditLog: { create: mock(async () => ({})) },
    };
}

afterEach(() => {
    delete process.env.REPORT_EVIDENCE_RETENTION_DAYS;
});

describe("retained chat evidence", () => {
    const cutoffOf = async () => {
        const tx = transaction();
        await eraseSentMessages(tx as never, "u1", now);
        const where = tx.report.findMany.mock.calls[0][0].where;
        expect(where.AND[0].OR[0]).toEqual({
            status: { in: ["open", "in_review"] },
        });
        return where.AND[0].OR[1].resolvedAt.gt as Date;
    };

    it("covers open reports and those closed within 30 days", async () => {
        expect(await cutoffOf()).toEqual(new Date("2027-03-02T00:00:00Z"));
    });
    it("follows the configured number of days", async () => {
        process.env.REPORT_EVIDENCE_RETENTION_DAYS = "7";
        expect(await cutoffOf()).toEqual(new Date("2027-03-25T00:00:00Z"));
    });
    it("ignores invalid settings", () => {
        for (const raw of [undefined, "", "-1", "abc", "1.5"])
            expect(reportEvidenceRetentionDays(raw)).toBe(30);
        expect(reportEvidenceRetentionDays("0")).toBe(0);
    });
    it("covers reports filed outside a thread", async () => {
        const tx = transaction([
            { conversationId: null, reporterId: "u2", reportedUserId: "u1", productId: null, product: null },
            { conversationId: null, reporterId: "u3", reportedUserId: null, productId: "p1", product: { sellerId: "u1" } },
        ]);
        await eraseSentMessages(tx as never, "u1", now);
        expect(tx.message.findMany.mock.calls[0][0].where.conversation).toEqual({
            NOT: {
                OR: [
                    { OR: [{ buyerId: "u2" }, { sellerId: "u2" }] },
                    { productId: "p1", buyerId: "u3" },
                ],
            },
        });
    });
});

describe("AccountErasureJob", () => {
    function setup(match: (where: Record<string, unknown>) => boolean) {
        const tx = transaction();
        const prisma = {
            user: {
                updateMany: mock(async () => ({ count: 0 })),
                findMany: mock(async (a: { where: Record<string, unknown> }) =>
                    match(a.where) ? [{ id: "u1" }] : [],
                ),
            },
            $transaction: mock(async (fn: (t: typeof tx) => unknown) => fn(tx)),
        };
        return { job: new AccountErasureJob(prisma as never), prisma, tx };
    }

    it("purges identity data only after 30 days", async () => {
        const t = setup((where) => "deletedAt" in where);
        await t.job.run(now);
        const where = t.prisma.user.findMany.mock.calls
            .map((c) => c[0].where)
            .find((w) => "deletedAt" in w)!;
        expect(where).toMatchObject({
            status: "deleted",
            deletedAt: { lte: new Date("2027-03-02T00:00:00Z") },
        });
        expect(t.tx.kycAsset.deleteMany).toHaveBeenCalledWith({
            where: { submissionId: { in: ["k1"] } },
        });
        expect(t.tx.kycSubmission.updateMany.mock.calls[0][0].data).toMatchObject({
            status: "expired",
            sealedPayload: new Uint8Array(0),
            studentIdHmac: "",
            purgedAt: now,
        });
    });
    it("keeps identity data while a report against the account is open", async () => {
        const t = setup((where) => "deletedAt" in where);
        t.tx.report.count.mockImplementation(async () => 1);
        await t.job.run(now);
        expect(t.tx.kycAsset.deleteMany).not.toHaveBeenCalled();
        expect(t.tx.kycSubmission.updateMany).not.toHaveBeenCalled();
    });
    it("starts retention now for accounts deleted without a date", async () => {
        const t = setup(() => false);
        await t.job.run(now);
        expect(t.prisma.user.updateMany).toHaveBeenCalledWith({
            where: { status: "deleted", deletedAt: null },
            data: { deletedAt: now },
        });
        expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });
    it("carries on after one account fails", async () => {
        const t = setup((where) => "messagesSent" in where);
        t.prisma.user.findMany.mockImplementationOnce(async () => [{ id: "u1" }, { id: "u2" }]);
        t.prisma.$transaction.mockRejectedValueOnce(new Error("x"));
        await t.job.run(now);
        expect(t.prisma.$transaction).toHaveBeenCalledTimes(2);
    });
});
