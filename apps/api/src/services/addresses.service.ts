import {
    ConflictException,
    Injectable,
    NotFoundException,
    UnauthorizedException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Prisma } from "../generated/prisma/client";
import {
    MAX_ADDRESSES_PER_USER,
    type CreateAddressInput,
    type UpdateAddressInput,
} from "../dtos/address.dto";

const select = {
    id: true,
    label: true,
    recipientName: true,
    phone: true,
    province: true,
    district: true,
    ward: true,
    line1: true,
    isDefault: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.AddressSelect;
type Row = Prisma.AddressGetPayload<{ select: typeof select }>;

const serialize = (row: Row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
});

const isUniqueViolation = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002";

/**
 * Ownership (IDOR): every read and write includes `userId` in its filter, and a
 * foreign or unknown id is indistinguishable (404). Ids are never trusted alone.
 */
@Injectable()
export class AddressesService {
    constructor(private readonly prisma: PrismaService) {}

    async list(userId: string) {
        const rows = await this.prisma.address.findMany({
            where: { userId },
            select,
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            take: MAX_ADDRESSES_PER_USER,
        });
        return { items: rows.map(serialize) };
    }

    async get(userId: string, id: string) {
        const row = await this.prisma.address.findFirst({
            where: { id, userId },
            select,
        });
        if (!row) throw new NotFoundException("Address not found");
        return serialize(row);
    }

    async create(userId: string, input: CreateAddressInput) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                // Serializes one user's inserts so the limit holds.
                const [user] = await tx.$queryRaw<
                    { status: string }[]
                >`SELECT status FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
                // Re-read under the lock: deletion may have won the race.
                if (user?.status !== "active")
                    throw new UnauthorizedException("Account is not active");
                const count = await tx.address.count({ where: { userId } });
                if (count >= MAX_ADDRESSES_PER_USER)
                    throw new UnprocessableEntityException(
                        `You can save at most ${MAX_ADDRESSES_PER_USER} addresses`,
                    );
                // The first address is always the default.
                const makeDefault = count === 0 || input.isDefault === true;
                if (makeDefault && count > 0)
                    await tx.address.updateMany({
                        where: { userId, isDefault: true },
                        data: { isDefault: false },
                    });
                const row = await tx.address.create({
                    data: {
                        userId,
                        label: input.label ?? null,
                        recipientName: input.recipientName,
                        phone: input.phone,
                        province: input.province,
                        district: input.district,
                        ward: input.ward,
                        line1: input.line1,
                        isDefault: makeDefault,
                    },
                    select,
                });
                return serialize(row);
            });
        } catch (error) {
            if (isUniqueViolation(error))
                throw new ConflictException(
                    "Address list changed concurrently; retry",
                );
            throw error;
        }
    }

    async update(userId: string, id: string, input: UpdateAddressInput) {
        const { isDefault, ...rest } = input;
        try {
            return await this.prisma.$transaction(async (tx) => {
                const current = await tx.address.findFirst({
                    where: { id, userId },
                    select: { id: true, isDefault: true },
                });
                if (!current) throw new NotFoundException("Address not found");
                // The default cannot be cleared directly; pick another default instead.
                const makeDefault = isDefault === true && !current.isDefault;
                if (makeDefault)
                    await tx.address.updateMany({
                        where: { userId, isDefault: true },
                        data: { isDefault: false },
                    });
                const result = await tx.address.updateMany({
                    where: { id, userId },
                    data: { ...rest, ...(makeDefault ? { isDefault: true } : {}) },
                });
                if (result.count === 0)
                    throw new NotFoundException("Address not found");
                const row = await tx.address.findFirstOrThrow({
                    where: { id, userId },
                    select,
                });
                return serialize(row);
            });
        } catch (error) {
            if (isUniqueViolation(error))
                throw new ConflictException(
                    "Address list changed concurrently; retry",
                );
            throw error;
        }
    }

    async setDefault(userId: string, id: string) {
        return this.update(userId, id, { isDefault: true });
    }

    async remove(userId: string, id: string): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            const current = await tx.address.findFirst({
                where: { id, userId },
                select: { isDefault: true },
            });
            if (!current) throw new NotFoundException("Address not found");
            await tx.address.deleteMany({ where: { id, userId } });
            if (current.isDefault) {
                // Promote the oldest remaining address so a default always exists.
                const next = await tx.address.findFirst({
                    where: { userId },
                    orderBy: { createdAt: "asc" },
                    select: { id: true },
                });
                if (next)
                    await tx.address.updateMany({
                        where: { id: next.id, userId },
                        data: { isDefault: true },
                    });
            }
        });
    }
}
