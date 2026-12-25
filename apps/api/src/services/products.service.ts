import { ProductStorageService } from "../storage/product-storage.service";
import type {} from "multer";
import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    Optional,
    HttpException,
    NotFoundException,
    UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { makeProductSlug } from "./product-slug";
import {
    PUBLIC_REVIEW_STATUSES,
    buildListQuery,
    nextCursor,
    shortIdRange,
} from "./product-catalog";
import type { ProductListQuery } from "../dtos/product-query.dto";
import { ProductPhotoService } from "../inspection/product-photo.service";
import {
    inspectionReportSchema,
    INSPECTION_PROMPT_VERSION,
} from "../inspection/inspection-report";
import { photoError } from "../inspection/photo-metadata";
import { PrismaService } from "../prisma/prisma.service";
import { ListingAlertsService } from "../notifications/listing-alerts.service";
import { assertUnlocked, freshExpiry, renewIfLapsed } from "./listing-policy";
import { KeywordFilterService } from "./keyword-filter.service";
import { computeReputation, REVIEW_VISIBLE } from "./reputation";
import type { ProductInput } from "../dtos/product.dto";
import { Prisma } from "../generated/prisma/client";

const include = {
    category: { select: { name: true } },
    seller: { select: { id: true, displayName: true } },
    images: { orderBy: { sortOrder: "asc" as const } },
    reviews: {
        orderBy: { revision: "desc" as const },
        take: 1,
        select: { reason: true },
    },
};
type Row = Prisma.ProductGetPayload<{ include: typeof include }>;
@Injectable()
export class ProductsService {
    private readonly logger = new Logger(ProductsService.name);
    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: ProductStorageService,
        private readonly photos: ProductPhotoService,
        @Optional() private readonly keywordFilter?: KeywordFilterService,
        @Optional() private readonly alerts?: ListingAlertsService,
    ) {}
    private serialize(row: Row, owner = true) {
        return {
            id: row.id,
            slug: row.slug,
            viewCount: row.viewCount,
            title: row.title,
            category: row.category.name,
            description: row.description,
            price: row.price,
            condition: row.condition,
            knownDefects: row.knownDefects ?? "",
            location: row.location,
            fulfillmentMethods: row.fulfillmentMethods,
            status: row.status,
            reviewStatus: row.reviewStatus,
            revision: row.revision,
            rejectionReason: owner ? (row.reviews[0]?.reason ?? null) : null,
            seller: row.seller,
            publishedAt: row.publishedAt?.toISOString() ?? null,
            updatedAt: row.updatedAt.toISOString(),
            images: row.images.map((image) => ({
                id: image.id,
                url: owner
                    ? `/api/products/mine/${row.id}/images/${image.id}`
                    : `/api/product-images/${image.id}`,
                mimeType: image.mimeType,
                sizeBytes: image.sizeBytes,
            })),
        };
    }
    /** The current seller's own listings (every status except deleted). */
    async list(sellerId: string) {
        const rows = await this.prisma.product.findMany({
            where: { deletedAt: null, sellerId },
            include,
            orderBy: { createdAt: "desc" },
            take: 100,
        });
        return rows.map((row) => this.serialize(row, true));
    }
    private serializeCard(row: Row) {
        return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            category: row.category.name,
            price: row.price,
            condition: row.condition,
            location: row.location,
            fulfillmentMethods: row.fulfillmentMethods,
            publishedAt: row.publishedAt?.toISOString() ?? null,
            seller: row.seller,
            imageCount: row.images.length,
            images: row.images.slice(0, 1).map((image) => ({
                id: image.id,
                url: `/api/product-images/${image.id}`,
            })),
        };
    }
    /** Public catalogue: cursor pagination, filters, accent-insensitive search. */
    async catalog(query: ProductListQuery) {
        const built = buildListQuery(query);
        const found = await this.prisma.$queryRaw<
            Array<{ id: string; k: unknown }>
        >(built.sql);
        const page = found.slice(0, built.limit);
        const rows = page.length
            ? await this.prisma.product.findMany({
                  where: { id: { in: page.map((r) => r.id) } },
                  include,
              })
            : [];
        const byId = new Map(rows.map((row) => [row.id, row]));
        const items = page
            .map((r) => byId.get(r.id))
            .filter((row): row is Row => !!row)
            .map((row) => this.serializeCard(row));
        return {
            items,
            nextCursor:
                found.length > built.limit
                    ? nextCursor(
                          built.sort,
                          page[page.length - 1],
                          built.offset,
                          page.length,
                      )
                    : null,
        };
    }
    private async sellerStats(sellerId: string) {
        const [user, active, rating] = await Promise.all([
            this.prisma.user.findUnique({
                where: { id: sellerId },
                select: { createdAt: true },
            }),
            this.prisma.product.count({
                where: {
                    sellerId,
                    deletedAt: null,
                    status: "published",
                    reviewStatus: { in: PUBLIC_REVIEW_STATUSES },
                },
            }),
            this.prisma.review.aggregate({
                where: { revieweeId: sellerId, status: REVIEW_VISIBLE },
                _avg: { rating: true },
                _count: { _all: true },
            }),
        ]);
        return {
            memberSince: (user?.createdAt ?? new Date()).toISOString(),
            activeListings: active,
            ratingAverage:
                rating._count._all > 0
                    ? Math.round((rating._avg.rating ?? 0) * 10) / 10
                    : null,
            ratingCount: rating._count._all,
        };
    }
    /**
     * Public detail by slug. Returns `{ redirectTo }` when the slug is stale
     * (the listing was renamed) so the controller can answer 301.
     */
    async bySlug(slug: string, viewerKey?: string) {
        const row = await this.prisma.product.findFirst({
            where: {
                slug,
                deletedAt: null,
                status: "published",
                reviewStatus: { in: PUBLIC_REVIEW_STATUSES },
            },
            include,
        });
        if (row) {
            const counted = await this.countView(row.id, viewerKey);
            if (counted) row.viewCount += 1;
            const { id: sellerId } = row.seller;
            return {
                redirectTo: null,
                product: {
                    ...this.serialize(row, false),
                    seller: {
                        ...row.seller,
                        ...(await this.sellerStats(sellerId)),
                    },
                },
            };
        }
        const range = shortIdRange(slug);
        if (range) {
            const candidates = await this.prisma.$queryRaw<
                Array<{ slug: string }>
            >(Prisma.sql`SELECT p.slug FROM products p WHERE p.id >= ${range[0]}::uuid AND p.id <= ${range[1]}::uuid AND p.deleted_at IS NULL AND p.status = 'published' AND p.review_status IN (${Prisma.join(PUBLIC_REVIEW_STATUSES)}) LIMIT 2`);
            if (candidates.length === 1 && candidates[0].slug !== slug)
                return { redirectTo: candidates[0].slug, product: null };
        }
        throw new NotFoundException("Listing not found");
    }
    /**
     * Counts a view at most once per viewer per day. `viewerKey` is an opaque
     * hash built by the controller (no raw IP / user agent reaches the DB).
     * Without a key (internal callers) every call counts, as before.
     */
    private async countView(productId: string, viewerKey?: string) {
        try {
            if (viewerKey) {
                const inserted = await this.prisma.$executeRaw`INSERT INTO product_views (id, product_id, viewer_hash, day) VALUES (${randomUUID()}::uuid, ${productId}::uuid, ${viewerKey}, CURRENT_DATE) ON CONFLICT (product_id, viewer_hash, day) DO NOTHING`;
                if (!inserted) return false;
            }
            await this.prisma
                .$executeRaw`UPDATE products SET view_count = view_count + 1 WHERE id = ${productId}::uuid`;
            return true;
        } catch {
            return false;
        }
    }
    /** Published listings in the same category with a comparable price. */
    async similar(id: string, limit = 8) {
        const base = await this.prisma.product.findFirst({
            where: {
                id,
                deletedAt: null,
                status: "published",
                reviewStatus: { in: PUBLIC_REVIEW_STATUSES },
            },
            select: { id: true, categoryId: true, price: true },
        });
        if (!base) throw new NotFoundException("Listing not found");
        const rows = await this.prisma.product.findMany({
            where: {
                id: { not: id },
                categoryId: base.categoryId,
                deletedAt: null,
                status: "published",
                reviewStatus: { in: PUBLIC_REVIEW_STATUSES },
                price: {
                    gte: Math.floor(base.price * 0.5),
                    lte: Math.ceil(base.price * 2),
                },
            },
            include,
            orderBy: { publishedAt: "desc" },
            take: 40,
        });
        const items = rows
            .sort(
                (a, b) =>
                    Math.abs(a.price - base.price) - Math.abs(b.price - base.price),
            )
            .slice(0, limit)
            .map((row) => this.serializeCard(row));
        return { items };
    }
    async sellerProfile(id: string) {
        const user = await this.prisma.user.findFirst({
            where: { id, status: "active" },
            select: { id: true, displayName: true, kycStatus: true },
        });
        if (!user) throw new NotFoundException("Seller not found");
        const [stats, sold, reviews, ratings] = await Promise.all([
            this.sellerStats(id),
            this.prisma.product.count({
                where: { sellerId: id, deletedAt: null, status: "sold" },
            }),
            this.prisma.review.findMany({
                where: { revieweeId: id, status: REVIEW_VISIBLE },
                orderBy: { createdAt: "desc" },
                take: 20,
                select: {
                    id: true,
                    rating: true,
                    comment: true,
                    createdAt: true,
                    reviewer: { select: { displayName: true } },
                },
            }),
            this.prisma.review.findMany({
                where: { revieweeId: id, status: REVIEW_VISIBLE },
                select: { rating: true },
            }),
        ]);
        // Same reputation rules as GET /reviews/users/:id (module C).
        const reputation = computeReputation({
            kycStatus: user.kycStatus,
            ratings: ratings.map((r) => r.rating),
        });
        return {
            id: user.id,
            displayName: user.displayName,
            verified: reputation.kycVerified,
            soldCount: sold,
            ...stats,
            ratingReliable: reputation.reliable,
            badges: reputation.badges,
            reviews: reviews.map((r) => ({
                id: r.id,
                author: r.reviewer.displayName,
                rating: r.rating,
                comment: r.comment,
                createdAt: r.createdAt.toISOString(),
            })),
        };
    }
    async get(id: string, sellerId?: string) {
        const row = await this.prisma.product.findFirst({
            where: {
                id,
                deletedAt: null,
                ...(sellerId
                    ? { sellerId }
                    : {
                          status: "published",
                          reviewStatus: { in: ["approved", "not_required"] },
                      }),
            },
            include,
        });
        if (!row) throw new NotFoundException("Listing not found");
        return this.serialize(row, !!sellerId);
    }
    async save(
        sellerId: string,
        dto: ProductInput,
        files: Express.Multer.File[],
        editingId?: string,
    ) {
        await this.keywordFilter?.assertAllowed(
            dto.title,
            dto.description,
            dto.knownDefects,
        );
        const digest = createHash("sha256").update(JSON.stringify(dto));
        for (const file of files) digest.update(file.buffer);
        const requestHash = digest.digest("hex");
        if (!editingId && dto.requestId) {
            const previous = await this.prisma.product.findUnique({
                where: { id: dto.requestId },
                include,
            });
            if (previous) {
                if (previous.sellerId !== sellerId || previous.deletedAt)
                    throw new ConflictException("Cannot create listing");
                if (previous.requestHash !== requestHash)
                    throw new ConflictException(
                        "Request ID was already used with different content",
                    );
                return this.serialize(previous);
            }
        }
        if (editingId) {
            // Cheap refusal before any photo work; checked again under the lock.
            const existing = await this.prisma.product.findFirst({
                where: { id: editingId, sellerId, deletedAt: null },
                select: { status: true },
            });
            if (!existing) throw new NotFoundException("Listing not found");
            if (existing.status === "sold")
                throw new ConflictException("Sold listings cannot be edited");
        }
        const category = await this.prisma.category.findFirst({
            where: { name: dto.category, isActive: true },
            orderBy: { sortOrder: "asc" },
        });
        if (!category) throw new BadRequestException("Category is unavailable");
        const uploads = dto.images
            .filter((image): image is { upload: number } => "upload" in image)
            .map((image) => image.upload);
        if (
            uploads.length !== files.length ||
            new Set(uploads).size !== uploads.length ||
            uploads.some((index) => !files[index])
        )
            throw new BadRequestException("Invalid photo order");
        const retained = dto.images
            .filter((image): image is { id: string } => "id" in image)
            .map((image) => image.id);
        if (
            new Set(retained).size !== retained.length ||
            (!editingId && retained.length)
        )
            throw new BadRequestException("Invalid photos");
        const written: string[] = [];
        let obsolete: string[] = [];
        let firstApproval = false;
        let stage = "photo_validation";
        try {
            const productId = editingId ?? dto.requestId ?? randomUUID();
            // Validate every original before writing any R2 object.
            const validated: Array<
                Awaited<ReturnType<ProductPhotoService["prepare"]>>
            > = [];
            for (let i = 0; i < files.length; i++) {
                const imageIndex = dto.images.findIndex(
                    (image) => "upload" in image && image.upload === i,
                );
                validated.push(
                    await this.photos.prepare(files[i].buffer, imageIndex),
                );
            }
            const prepared = validated.map((photo, i) => ({
                id: randomUUID(),
                objectKey: "",
                mimeType: "image/webp",
                sizeBytes: photo.bytes.length,
                sha256: createHash("sha256")
                    .update(files[i].buffer)
                    .digest("hex"),
            }));
            const hashes = new Map<string, string>(
                prepared.map((image) => [image.id, image.sha256]),
            );
            // Unrelated to the public image ids; generated once and passed on.
            const originalKeys = prepared.map(() => this.storage.originalKey());
            if (prepared.length) {
                stage = "evidence_save";
                // Track every original before any upload; one database round trip.
                await this.prisma.productEvidence.createMany({
                    data: prepared.map((image, i) => ({
                        id: image.id,
                        productId,
                        originalKey: originalKeys[i],
                        originalMime: validated[i].originalMime,
                        sha256: image.sha256,
                        metadata: validated[i].metadata,
                        expiresAt: new Date(Date.now() + 30 * 86400000),
                    })),
                });
            }
            stage = "photo_upload";
            // At most two photos (four PUTs) in flight. Settle the entire batch
            // before throwing so cleanup cannot race an unfinished upload.
            for (let offset = 0; offset < prepared.length; offset += 2) {
                const results = await Promise.allSettled(
                    prepared
                        .slice(offset, offset + 2)
                        .flatMap((image, index) => {
                            const i = offset + index;
                            written.push(originalKeys[i]);
                            return [
                                this.storage
                                    .put(image.id, validated[i].bytes)
                                    .then((key) => {
                                        image.objectKey = key;
                                        written.push(key);
                                    }),
                                this.storage.putOriginal(
                                    originalKeys[i],
                                    files[i].buffer,
                                ),
                            ];
                        }),
                );
                const failed = results.find(
                    (result) => result.status === "rejected",
                );
                if (failed?.status === "rejected") throw failed.reason;
            }
            stage = "listing_transaction";
            const row = await this.prisma.$transaction(
                async (tx) => {
                    let current: Row | null = null;
                    // Lock order: user before product. Holds off account
                    // deletion until the listing is written.
                    const [seller] = await tx.$queryRaw<
                        { status: string }[]
                    >`SELECT status FROM users WHERE id = ${sellerId}::uuid FOR SHARE`;
                    if (seller?.status !== "active")
                        throw new UnauthorizedException(
                            "Account is not active",
                        );
                    if (editingId) {
                        await tx.$queryRaw`SELECT id FROM products WHERE id = ${editingId}::uuid FOR UPDATE`;
                        current = await tx.product.findFirst({
                            where: { id: editingId, sellerId, deletedAt: null },
                            include,
                        });
                        if (!current)
                            throw new NotFoundException("Listing not found");
                        if (current.status === "sold")
                            throw new ConflictException(
                                "Sold listings cannot be edited",
                            );
                        if (
                            retained.some(
                                (id) =>
                                    !current!.images.some(
                                        (image) => image.id === id,
                                    ),
                            )
                        )
                            throw new BadRequestException("Invalid photos");
                        obsolete = current.images
                            .filter((image) => !retained.includes(image.id))
                            .map((image) => image.objectKey);

                        if (current.reviewStatus === "seller_confirmation") {
                            const currentReview =
                                await tx.productReview.findFirst({
                                    where: {
                                        productId: current.id,
                                        revision: current.revision,
                                        status: "seller_confirmation",
                                    },
                                    select: { id: true },
                                });
                            const unchangedTerms =
                                files.length === 0 &&
                                currentReview &&
                                !current.moderationLockedAt &&
                                current.title === dto.title &&
                                current.categoryId === category.id &&
                                current.category.name === dto.category &&
                                current.description === dto.description &&
                                current.condition === dto.condition &&
                                (current.knownDefects ?? "") ===
                                    dto.knownDefects &&
                                current.location === dto.location &&
                                current.fulfillmentMethods.length ===
                                    dto.fulfillmentMethods.length &&
                                current.fulfillmentMethods.every(
                                    (method, index) =>
                                        method ===
                                        dto.fulfillmentMethods[index],
                                ) &&
                                current.images.length === dto.images.length &&
                                current.images.every(
                                    (image, index) =>
                                        "id" in dto.images[index] &&
                                        image.id === dto.images[index].id,
                                );
                            if (unchangedTerms && currentReview) {
                                const publishedAt = new Date();
                                firstApproval =
                                    !(await tx.productReview.findFirst({
                                        where: {
                                            productId: current.id,
                                            status: "approved",
                                            revision: { lt: current.revision },
                                        },
                                        select: { id: true },
                                    }));
                                await tx.product.update({
                                    where: { id: current.id },
                                    data: {
                                        price: dto.price,
                                        status: "published",
                                        reviewStatus: "approved",
                                        publishedAt,
                                        ...freshExpiry(publishedAt),
                                    },
                                });
                                const approved =
                                    await tx.productReview.updateMany({
                                        where: {
                                            id: currentReview.id,
                                            status: "seller_confirmation",
                                        },
                                        data: { status: "approved" },
                                    });
                                if (approved.count !== 1)
                                    throw new ConflictException(
                                        "Seller confirmation is no longer current",
                                    );
                                return tx.product.findUniqueOrThrow({
                                    where: { id: current.id },
                                    include,
                                });
                            }
                        }
                    }
                    if (retained.length) {
                        const evidence = await tx.productEvidence.findMany({
                            where: { id: { in: retained }, productId },
                            select: { id: true, sha256: true },
                        });
                        for (const item of evidence)
                            hashes.set(item.id, item.sha256);
                        const valid = new Set(evidence.map((item) => item.id));
                        for (const id of retained)
                            if (!valid.has(id))
                                throw photoError(
                                    dto.images.findIndex(
                                        (image) =>
                                            "id" in image && image.id === id,
                                    ),
                                    "ORIGINAL_REQUIRED",
                                );
                    }
                    const imageData = dto.images
                        .map((image, sortOrder) => ({
                            ...("upload" in image
                                ? prepared[image.upload]
                                : current!.images.find(
                                      (item) => item.id === image.id,
                                  )!),
                            sortOrder,
                        }))
                        .map(
                            ({
                                id,
                                objectKey,
                                mimeType,
                                sizeBytes,
                                sortOrder,
                            }) => ({
                                id,
                                objectKey,
                                mimeType,
                                sizeBytes,
                                sortOrder,
                            }),
                        );
                    const data = {
                        categoryId: category.id,
                        title: dto.title,
                        description: dto.description,
                        price: dto.price,
                        amount: 1,
                        condition: dto.condition,
                        knownDefects: dto.knownDefects,
                        location: dto.location,
                        fulfillmentMethods: dto.fulfillmentMethods,
                    };
                    const revision = (current?.revision ?? 0) + 1;
                    if (current)
                        await tx.productReview.updateMany({
                            where: {
                                productId,
                                status: {
                                    in: ["pending", "seller_confirmation"],
                                },
                            },
                            data: { status: "superseded" },
                        });
                    if (current)
                        await tx.productImage.deleteMany({
                            where: { productId: current.id },
                        });
                    const review = {
                        revision,
                        snapshot: {
                            ...data,
                            category: dto.category,
                            images: imageData.map((image) => ({
                                ...image,
                                sha256: hashes.get(image.id)!,
                            })),
                        },
                        inspections: {
                            create: {
                                promptVersion: INSPECTION_PROMPT_VERSION,
                            },
                        },
                    };
                    const submission = {
                        ...data,
                        ...(current && current.title !== dto.title
                            ? { slug: makeProductSlug(dto.title, current.id) }
                            : {}),
                        status: "hidden",
                        reviewStatus: "pending",
                        revision,
                        publishedAt: null,
                        images: { createMany: { data: imageData } },
                        reviews: { create: review },
                    };
                    const result = current
                        ? await tx.product.update({
                              where: { id: current.id },
                              data: submission,
                              include,
                          })
                        : await tx.product.create({
                              data: {
                                  ...submission,
                                  id: productId,
                                  slug: makeProductSlug(data.title, productId),
                                  sellerId,
                                  requestHash,
                              },
                              include,
                          });
                    return result;
                },
                { timeout: 15000 },
            );
            await Promise.allSettled(
                obsolete.map((key) => this.storage.delete(key)),
            );
            if (firstApproval) await this.alerts?.listingApproved(row.id);
            return this.serialize(row);
        } catch (error) {
            // Expected validation errors need no log. Include service failures:
            // Nest does not log HttpExceptions such as R2's 503 automatically.
            if (!(error instanceof HttpException) || error.getStatus() >= 500) {
                const code =
                    error &&
                    typeof error === "object" &&
                    "code" in error &&
                    typeof error.code === "string" &&
                    /^[A-Z0-9_]{1,40}$/.test(error.code)
                        ? error.code
                        : "UNAVAILABLE";
                this.logger.error(
                    `Listing save failed: stage=${stage} code=${code}`,
                );
            }
            const cleanup = await Promise.allSettled(
                written.map((key) => this.storage.delete(key)),
            );
            if (cleanup.some((result) => result.status === "rejected"))
                this.logger.warn(
                    "Product object cleanup incomplete; original expiry remains tracked",
                );
            if (
                !editingId &&
                dto.requestId &&
                error &&
                typeof error === "object" &&
                "code" in error &&
                error.code === "P2002"
            ) {
                const previous = await this.prisma.product.findFirst({
                    where: {
                        id: dto.requestId,
                        sellerId,
                        requestHash,
                        deletedAt: null,
                    },
                    include,
                });
                if (previous) return this.serialize(previous);
                throw new ConflictException(
                    "Cannot create listing with this request ID",
                );
            }
            throw error;
        }
    }
    async status(
        id: string,
        sellerId: string,
        status: "published" | "hidden" | "sold",
    ) {
        return this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
            const row = await tx.product.findFirst({
                where: { id, sellerId, deletedAt: null },
            });
            if (!row) throw new NotFoundException("Listing not found");
            if (
                status === "published" &&
                !["approved", "not_required"].includes(row.reviewStatus)
            )
                throw new ConflictException(
                    "Listing must be approved by an administrator",
                );
            if (row.status === "sold" && status !== "sold")
                throw new ConflictException("Sold listings cannot be reopened");
            if (status !== "hidden") assertUnlocked(row);
            return this.serialize(
                await tx.product.update({
                    where: { id },
                    data: {
                        status,
                        ...(status === "sold" && !row.soldAt
                            ? { soldAt: new Date() }
                            : {}),
                        ...(status === "published" && !row.publishedAt
                            ? { publishedAt: new Date() }
                            : {}),
                        ...(status === "published"
                            ? renewIfLapsed(row.expiresAt)
                            : {}),
                    },
                    include,
                }),
            );
        });
    }
    async remove(id: string, sellerId: string) {
        await this.prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
                const row = await tx.product.findFirst({
                    where: { id, sellerId, deletedAt: null },
                });
                if (!row) throw new NotFoundException();
                if (
                    row.status === "sold" ||
                    (await tx.order.count({ where: { productId: id } }))
                )
                    throw new ConflictException(
                        "Listings with sales or orders cannot be deleted",
                    );
                await tx.product.update({
                    where: { id },
                    data: { deletedAt: new Date(), status: "hidden" },
                });
                await tx.productReview.updateMany({
                    where: { productId: id, status: "pending" },
                    data: { status: "superseded" },
                });
                await tx.productInspection.updateMany({
                    where: {
                        review: { productId: id },
                        status: { in: ["queued", "processing"] },
                    },
                    data: { status: "cancelled", errorCode: "LISTING_DELETED" },
                });
            },
            { timeout: 15000 },
        );
    }
    async inspection(id: string, sellerId: string) {
        const product = await this.prisma.product.findFirst({
            where: { id, sellerId, deletedAt: null },
            select: { revision: true, reviewStatus: true },
        });
        if (!product) throw new NotFoundException();
        const review = await this.prisma.productReview.findFirst({
            where: {
                productId: id,
                revision: product.revision,
                product: { sellerId, deletedAt: null },
            },
            select: {
                inspections: {
                    orderBy: { createdAt: "desc" },
                    take: 1,
                    select: {
                        id: true,
                        status: true,
                        attempts: true,
                        promptVersion: true,
                        errorCode: true,
                        report: true,
                        createdAt: true,
                        updatedAt: true,
                    },
                },
            },
        });
        const inspection = review?.inspections[0];
        return {
            revision: product.revision,
            reviewStatus: product.reviewStatus,
            inspection: inspection
                ? {
                      ...inspection,
                      // Only completed, validated observations. Never evidence metadata,
                      // provider response bodies, private keys or previous revisions.
                      report:
                          inspection.status === "completed"
                              ? inspectionReportSchema.parse(inspection.report)
                              : null,
                      createdAt: inspection.createdAt.toISOString(),
                      updatedAt: inspection.updatedAt.toISOString(),
                  }
                : null,
        };
    }
    async image(id: string, sellerId?: string, productId?: string) {
        const image = await this.prisma.productImage.findFirst({
            where: {
                id,
                product: {
                    deletedAt: null,
                    ...(sellerId
                        ? { id: productId, sellerId }
                        : {
                              status: "published",
                              reviewStatus: {
                                  in: ["approved", "not_required"],
                              },
                          }),
                },
            },
            select: { objectKey: true },
        });
        if (!image) throw new NotFoundException();
        return this.storage.read(image.objectKey);
    }
}
