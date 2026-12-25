import { describe, expect, it } from "@jest/globals";
import {
    NotFoundException,
    UnauthorizedException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { AddressesService } from "../../../src/services/addresses.service";
import type { PrismaService } from "../../../src/prisma/prisma.service";

type Row = {
    id: string;
    userId: string;
    label: string | null;
    recipientName: string;
    phone: string;
    province: string;
    district: string;
    ward: string;
    line1: string;
    isDefault: boolean;
    createdAt: Date;
    updatedAt: Date;
};
type Where = { id?: string; userId?: string; isDefault?: boolean };

/** Stateful in-memory stand-in implementing just the address calls used. */
function fakePrisma() {
    const rows: Row[] = [];
    let clock = 0;
    const match = (row: Row, where: Where = {}) =>
        (where.id === undefined || row.id === where.id) &&
        (where.userId === undefined || row.userId === where.userId) &&
        (where.isDefault === undefined || row.isDefault === where.isDefault);
    const address = {
        count: async ({ where }: { where: Where }) =>
            rows.filter((r) => match(r, where)).length,
        findMany: async ({ where }: { where: Where }) =>
            rows.filter((r) => match(r, where)),
        findFirst: async ({
            where,
            orderBy,
        }: {
            where: Where;
            orderBy?: unknown;
        }) => {
            void orderBy;
            return (
                [...rows]
                    .sort((a, b) => +a.createdAt - +b.createdAt)
                    .find((r) => match(r, where)) ?? null
            );
        },
        findFirstOrThrow: async ({ where }: { where: Where }) => {
            const row = rows.find((r) => match(r, where));
            if (!row) throw new Error("missing");
            return row;
        },
        create: async ({ data }: { data: Partial<Row> }) => {
            const row = {
                id: `00000000-0000-4000-8000-${String(++clock).padStart(12, "0")}`,
                createdAt: new Date(1_700_000_000_000 + clock),
                updatedAt: new Date(1_700_000_000_000 + clock),
                ...data,
            } as Row;
            rows.push(row);
            return row;
        },
        updateMany: async ({
            where,
            data,
        }: {
            where: Where;
            data: Partial<Row>;
        }) => {
            const hit = rows.filter((r) => match(r, where));
            hit.forEach((r) => Object.assign(r, data));
            return { count: hit.length };
        },
        deleteMany: async ({ where }: { where: Where }) => {
            const hit = rows.filter((r) => match(r, where));
            hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
            return { count: hit.length };
        },
    };
    const locks: string[] = [];
    const account = { status: "active" };
    const $queryRaw = async (sql: TemplateStringsArray) => {
        locks.push(sql.join("?"));
        return [{ status: account.status }];
    };
    const prisma = {
        address,
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
            fn({ address, $queryRaw }),
    };
    return { rows, locks, account, service: new AddressesService(prisma as unknown as PrismaService) };
}

const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const input = {
    recipientName: "Nguyen An",
    phone: "0901234567",
    province: "TP. Ho Chi Minh",
    district: "Go Vap",
    ward: "Hanh Thong",
    line1: "12 Nguyen Van Bao",
};

describe("AddressesService", () => {
    it("locks the user row before counting and inserting", async () => {
        const { service, locks } = fakePrisma();
        await service.create(alice, input);
        expect(locks).toHaveLength(1);
        expect(locks[0]).toContain("FROM users");
        expect(locks[0]).toContain("FOR NO KEY UPDATE");
    });

    it("rejects an account that is no longer active", async () => {
        const { service, rows, account } = fakePrisma();
        account.status = "deleted";
        await expect(service.create(alice, input)).rejects.toBeInstanceOf(UnauthorizedException);
        expect(rows).toHaveLength(0);
    });

    it("makes the first address the default and moves the default on request", async () => {
        const { service } = fakePrisma();
        const first = await service.create(alice, input);
        const second = await service.create(alice, { ...input, line1: "34 Quang Trung" });
        expect(first.isDefault).toBe(true);
        expect(second.isDefault).toBe(false);
        const third = await service.create(alice, { ...input, line1: "56 Le Loi", isDefault: true });
        expect(third.isDefault).toBe(true);
        const list = (await service.list(alice)).items;
        expect(list.filter((a) => a.isDefault)).toHaveLength(1);
        await service.setDefault(alice, second.id);
        const after = (await service.list(alice)).items;
        expect(after.find((a) => a.isDefault)?.id).toBe(second.id);
        expect(after.filter((a) => a.isDefault)).toHaveLength(1);
    });

    it("never reads, updates, defaults or deletes another user's address", async () => {
        const { service, rows } = fakePrisma();
        const mine = await service.create(alice, input);
        await expect(service.get(bob, mine.id)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.update(bob, mine.id, { line1: "hacked" })).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.setDefault(bob, mine.id)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.remove(bob, mine.id)).rejects.toBeInstanceOf(NotFoundException);
        expect(rows).toHaveLength(1);
        expect(rows[0].line1).toBe(input.line1);
        expect((await service.list(bob)).items).toEqual([]);
    });

    it("does not touch another user's default when setting one's own", async () => {
        const { service } = fakePrisma();
        await service.create(alice, input);
        const bobs = await service.create(bob, input);
        const bobSecond = await service.create(bob, { ...input, isDefault: true });
        expect((await service.list(alice)).items[0].isDefault).toBe(true);
        expect(bobs.isDefault).toBe(true);
        expect(bobSecond.isDefault).toBe(true);
    });

    it("promotes the oldest remaining address when the default is deleted", async () => {
        const { service } = fakePrisma();
        const a = await service.create(alice, input);
        const b = await service.create(alice, { ...input, line1: "34 Quang Trung" });
        await service.remove(alice, a.id);
        const list = (await service.list(alice)).items;
        expect(list).toHaveLength(1);
        expect(list[0].id).toBe(b.id);
        expect(list[0].isDefault).toBe(true);
    });

    it("cannot clear the default flag directly and enforces the address limit", async () => {
        const { service } = fakePrisma();
        const a = await service.create(alice, input);
        const updated = await service.update(alice, a.id, { isDefault: false, label: "Home" });
        expect(updated.isDefault).toBe(true);
        expect(updated.label).toBe("Home");
        for (let i = 1; i < 10; i++) await service.create(alice, input);
        await expect(service.create(alice, input)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
});
