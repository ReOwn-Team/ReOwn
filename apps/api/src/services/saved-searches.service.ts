import {
    Injectable,
    NotFoundException,
    UnauthorizedException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
    MAX_SAVED_SEARCHES,
    savedSearchFiltersSchema,
    type SavedSearchFilters,
} from "../dtos/listing-management.dto";
import { foldVietnamese } from "./product-catalog";

export type MatchableProduct = {
    title: string;
    description?: string;
    category: string;
    condition: string;
    price: number;
    location: string;
};

/**
 * Pure matcher mirroring the browse filters: every filter present must hold.
 * Text is accent- and case-insensitive and every word must appear in the
 * title or description (a prefix of a word counts, like the catalogue search).
 */
export function matchesFilters(
    filters: SavedSearchFilters,
    product: MatchableProduct,
): boolean {
    if (filters.category?.length && !filters.category.includes(product.category))
        return false;
    if (filters.condition?.length && !filters.condition.includes(product.condition))
        return false;
    if (filters.minPrice !== undefined && product.price < filters.minPrice)
        return false;
    if (filters.maxPrice !== undefined && product.price > filters.maxPrice)
        return false;
    if (filters.location) {
        const wanted = foldVietnamese(filters.location).trim();
        if (wanted && !foldVietnamese(product.location).includes(wanted))
            return false;
    }
    if (filters.q) {
        const haystack = foldVietnamese(
            `${product.title} ${product.description ?? ""}`,
        );
        const words = foldVietnamese(filters.q).split(/[^a-z0-9]+/).filter(Boolean);
        if (!words.every((w) => haystack.includes(w))) return false;
    }
    return true;
}

const view = (row: {
    id: string;
    name: string;
    filters: unknown;
    alertEnabled: boolean;
    lastAlertAt: Date | null;
    createdAt: Date;
}) => ({
    id: row.id,
    name: row.name,
    filters: row.filters as SavedSearchFilters,
    alertEnabled: row.alertEnabled,
    lastAlertAt: row.lastAlertAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
});

/** Every query is scoped by the authenticated user id (IDOR-safe by construction). */
@Injectable()
export class SavedSearchesService {
    constructor(private readonly prisma: PrismaService) {}

    async list(userId: string) {
        const rows = await this.prisma.savedSearch.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
            take: MAX_SAVED_SEARCHES,
        });
        return { items: rows.map(view) };
    }

    async create(
        userId: string,
        input: { name: string; filters: SavedSearchFilters; alertEnabled: boolean },
    ) {
        const row = await this.prisma.$transaction(async (tx) => {
            // Serialize per user so parallel requests cannot pass the limit.
            const [user] = await tx.$queryRaw<
                { status: string }[]
            >`SELECT status FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
            if (user?.status !== "active")
                throw new UnauthorizedException("Account is not active");
            const count = await tx.savedSearch.count({ where: { userId } });
            if (count >= MAX_SAVED_SEARCHES)
                throw new UnprocessableEntityException(
                    "Saved search limit reached",
                );
            return tx.savedSearch.create({ data: { userId, ...input } });
        });
        return view(row);
    }

    async update(
        userId: string,
        id: string,
        input: {
            name?: string;
            filters?: SavedSearchFilters;
            alertEnabled?: boolean;
        },
    ) {
        const { count } = await this.prisma.savedSearch.updateMany({
            where: { id, userId },
            data: input,
        });
        if (!count) throw new NotFoundException("Saved search not found");
        const row = await this.prisma.savedSearch.findFirst({
            where: { id, userId },
        });
        if (!row) throw new NotFoundException("Saved search not found");
        return view(row);
    }

    async remove(userId: string, id: string) {
        const { count } = await this.prisma.savedSearch.deleteMany({
            where: { id, userId },
        });
        if (!count) throw new NotFoundException("Saved search not found");
    }

    /**
     * For other code (e.g. a notifier) to call when a listing goes live:
     * returns the alert-enabled searches (never the seller's own) whose
     * filters match, and stamps `lastAlertAt` on them. Sends nothing itself.
     */
    async matchNewListing(
        product: MatchableProduct & { sellerId: string },
        now = new Date(),
    ): Promise<Array<{ searchId: string; userId: string; name: string }>> {
        const candidates = await this.prisma.savedSearch.findMany({
            where: { alertEnabled: true, userId: { not: product.sellerId } },
            take: 5000,
            orderBy: { createdAt: "asc" },
        });
        const hits = candidates.filter((row) => {
            const parsed = savedSearchFiltersSchema.safeParse(row.filters);
            return parsed.success && matchesFilters(parsed.data, product);
        });
        if (hits.length)
            await this.prisma.savedSearch.updateMany({
                where: { id: { in: hits.map((h) => h.id) } },
                data: { lastAlertAt: now },
            });
        return hits.map((h) => ({ searchId: h.id, userId: h.userId, name: h.name }));
    }
}
