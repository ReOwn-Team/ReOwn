import { createServer, type Server } from "node:http";
import type { components, UserProfile } from "@reown/api-contract";
import type { ApiProduct } from "@/lib/products/client";

/**
 * Marketplace part of the e2e API double:
 *  - browser routes (/api/favorites, /api/addresses, /api/orders, /api/reviews,
 *    /api/moderation) answered from page.route in fixtures.ts, and
 *  - a tiny HTTP server standing in for the Nest API that server components
 *    call through API_INTERNAL_URL (page.route cannot see those requests).
 * Both read the same per-test state, so a listing seeded or created in a test
 * is visible to RSC pages and to client fetches alike.
 */
type Order = components["schemas"]["OrderResponse"];
type Review = components["schemas"]["ReviewResponse"];
type Address = {
    id: string;
    label: string | null;
    recipientName: string;
    phone: string;
    province: string;
    district: string;
    ward: string;
    line1: string;
    isDefault: boolean;
};

/**
 * Fixed catalogue present in every test. The home page is ISR-cached (30 s)
 * and may be regenerated while any test runs, so it must always see the same
 * newest/budget listings; test-seeded listings are dated older on purpose.
 */
const BASELINE: Array<{
    n: number;
    title: string;
    price: number;
    category: string;
    condition: string;
    seller: string;
    image: string;
}> = [
    { n: 1, title: "Bộ sách cho kỳ học mới", price: 180_000, category: "Sách", condition: "Dùng tốt", seller: "Thu Hà", image: "books" },
    { n: 2, title: "Laptop học tập 14 inch", price: 1_000_000, category: "Laptop", condition: "Dùng tốt", seller: "Minh Anh", image: "laptop" },
    { n: 3, title: "Tai nghe chụp tai không dây", price: 450_000, category: "Phụ kiện", condition: "Như mới", seller: "Hoàng Nam", image: "headphones" },
    { n: 4, title: "Ghế cho góc học tập", price: 350_000, category: "Đồ dùng", condition: "Dùng tốt", seller: "Quốc Bảo", image: "chair" },
    { n: 5, title: "Điện thoại cho nhu cầu cơ bản", price: 1_500_000, category: "Điện thoại", condition: "Dùng tốt", seller: "Gia Huy", image: "phone" },
    { n: 6, title: "Máy ảnh cho người mới bắt đầu", price: 1_800_000, category: "Sở thích", condition: "Cần sửa chữa", seller: "Phương Linh", image: "camera" },
    { n: 7, title: "Sách đọc thêm cuối tuần", price: 95_000, category: "Sách", condition: "Dùng tốt", seller: "Ngọc Mai", image: "books" },
    { n: 8, title: "Đèn bàn học chống chói", price: 220_000, category: "Đồ dùng", condition: "Như mới", seller: "Thu Hà", image: "chair" },
];
const hex = (n: number, width = 12) => n.toString(16).padStart(width, "0");
export const baselineSlug = (n: number) => `baseline-${n}-${hex(n, 8)}`;
function baselineProducts(): ApiProduct[] {
    const sellers = new Map<string, string>();
    return BASELINE.map((item) => {
        if (!sellers.has(item.seller))
            sellers.set(item.seller, `0b5e11e0-0000-4000-8000-${hex(sellers.size + 1)}`);
        const imageId = `0b5e11e1-0000-4000-8000-${hex(item.n)}`;
        return {
            id: `0b5e11e2-0000-4000-8000-${hex(item.n)}`,
            slug: baselineSlug(item.n),
            title: item.title,
            category: item.category,
            description: `${item.title}, còn dùng tốt.`,
            price: item.price,
            condition: item.condition,
            knownDefects: "",
            location: "TP. Hồ Chí Minh",
            fulfillmentMethods: ["meetup"],
            status: "published",
            reviewStatus: "approved",
            revision: 1,
            rejectionReason: null,
            viewCount: 0,
            seller: { id: sellers.get(item.seller)!, displayName: item.seller },
            // Newer than anything a test seeds, so "Mới đăng" never changes.
            publishedAt: new Date(Date.UTC(2026, 11, 20, 12, 60 - item.n)).toISOString(),
            updatedAt: "2026-12-20T12:00:00.000Z",
            images: [
                {
                    id: imageId,
                    url: `/figma/${item.image}.png`,
                    mimeType: "image/png",
                    sizeBytes: 1000,
                },
            ],
        };
    });
}

export type MarketState = {
    /**
     * Default seller of seeded listings. A fresh id per test: the Next.js data
     * cache keeps seller/listing pages for up to 60 s, so a shared id could
     * serve another test's listings.
     */
    seller: { id: string; displayName: string };
    products: Map<string, ApiProduct>;
    users: Map<string, UserProfile>;
    favorites: string[];
    addresses: Address[];
    orders: Map<string, Order & { _key: string; _reviewedBy: string[] }>;
    reviews: Review[];
    blocks: Set<string>;
    reports: { targetType: string; targetId: string; reasonCode: string }[];
    savedSearches: { id: string; name: string; filters: Record<string, unknown>; alertEnabled: boolean; lastAlertAt: null; createdAt: string }[];
    bumped: Map<string, number>;
    /** Listings locked by moderators (LISTING_LOCKED). */
    locked: Set<string>;
    /** Listing expiry by product id; absent means none recorded. */
    expiresAt: Map<string, string>;
};

export function createMarketState(
    products: Map<string, ApiProduct>,
    users: Map<string, UserProfile>,
): MarketState {
    const state: MarketState = {
        seller: { id: crypto.randomUUID(), displayName: "Minh Anh" },
        products,
        users,
        favorites: [],
        addresses: [],
        orders: new Map(),
        reviews: [],
        blocks: new Set(),
        reports: [],
        savedSearches: [],
        bumped: new Map(),
        locked: new Set(),
        expiresAt: new Map(),
    };
    for (const product of baselineProducts()) seedListing(state, product);
    return state;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isPublic = (p: ApiProduct) =>
    p.status === "published" &&
    (p.reviewStatus === "approved" || p.reviewStatus === "not_required");

export function seedListing(
    state: MarketState,
    over: Partial<ApiProduct> = {},
): ApiProduct {
    const id = over.id ?? crypto.randomUUID();
    const imageId = crypto.randomUUID();
    const product: ApiProduct = {
        id,
        slug: `may-anh-fujifilm-${id.slice(0, 8)}`,
        title: "Máy ảnh Fujifilm X-T20",
        category: "Phụ kiện",
        description: "Máy chạy tốt, kèm sạc và pin phụ.",
        price: 6_500_000,
        condition: "Dùng tốt",
        knownDefects: "Trầy nhẹ ở đáy máy.",
        location: "TP. Hồ Chí Minh",
        fulfillmentMethods: ["meetup", "shipping"],
        status: "published",
        reviewStatus: "approved",
        revision: 1,
        rejectionReason: null,
        viewCount: 3,
        seller: { ...state.seller },
        // Older than the baseline catalogue (see BASELINE).
        publishedAt: "2026-12-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
        images: [
            {
                id: imageId,
                url: `/api/product-images/${imageId}`,
                mimeType: "image/webp",
                sizeBytes: 1000,
            },
        ],
        ...over,
    };
    state.products.set(id, product);
    if (!state.users.has(product.seller.id))
        state.users.set(product.seller.id, {
            id: product.seller.id,
            displayName: product.seller.displayName,
            email: `${product.seller.id}@example.com`,
            phone: "+84900000000",
            avatarKey: null,
            emailVerified: 1,
            phoneVerified: 1,
            kycStatus: 2,
            role: "user",
            status: "active",
        });
    return product;
}

function card(p: ApiProduct): components["schemas"]["ProductCard"] {
    return {
        id: p.id,
        slug: p.slug,
        title: p.title,
        category: p.category,
        price: p.price,
        condition: p.condition,
        location: p.location,
        fulfillmentMethods: p.fulfillmentMethods,
        publishedAt: p.publishedAt,
        seller: p.seller,
        imageCount: p.images.length,
        images: p.images.map((i) => ({ id: i.id, url: i.url })),
    };
}

function sellerReviews(state: MarketState, sellerId: string) {
    return state.reviews.filter((r) => r.revieweeId === sellerId);
}

function sellerStats(state: MarketState, sellerId: string) {
    const reviews = sellerReviews(state, sellerId);
    const average = reviews.length
        ? Math.round(
              (reviews.reduce((a, r) => a + r.rating, 0) / reviews.length) * 10,
          ) / 10
        : null;
    return {
        activeListings: [...state.products.values()].filter(
            (p) => p.seller.id === sellerId && isPublic(p),
        ).length,
        ratingAverage: average,
        ratingCount: reviews.length,
        memberSince: "2025-03-01T00:00:00.000Z",
    };
}

/** Public catalogue page, same shape for the browser BFF and the internal API. */
export function publicPage(state: MarketState, search: URLSearchParams) {
    return internalProducts(
        state,
        new URL(`http://x/api/v1/products?${search.toString()}`),
    ).body;
}

/** Requests the Next.js server makes to API_INTERNAL_URL/api/v1/products/... */
function internalProducts(state: MarketState, url: URL) {
    const rest = url.pathname.replace(/^\/api\/v1\/products\/?/, "");
    const parts = rest.split("/").filter(Boolean);
    if (!parts.length) {
        const q = url.searchParams;
        const items = [...state.products.values()]
            .filter(isPublic)
            .filter(
                (p) =>
                    !q.get("category") ||
                    q.get("category")!.split(",").includes(p.category),
            )
            .filter((p) => !q.get("maxPrice") || p.price <= Number(q.get("maxPrice")))
            .filter((p) => !q.get("minPrice") || p.price >= Number(q.get("minPrice")))
            .filter((p) => !q.get("condition") || p.condition === q.get("condition"))
            .filter(
                (p) =>
                    !q.get("location") ||
                    p.location.toLowerCase().includes(q.get("location")!.toLowerCase()),
            )
            .filter((p) => !q.get("sellerId") || p.seller.id === q.get("sellerId"))
            .filter(
                (p) =>
                    !q.get("q") ||
                    p.title.toLowerCase().includes(q.get("q")!.toLowerCase()),
            )
            .sort((a, b) =>
                q.get("sort") === "price_asc"
                    ? a.price - b.price
                    : q.get("sort") === "price_desc"
                      ? b.price - a.price
                      : (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
            )
            .slice(0, Number(q.get("limit") ?? 24))
            .map(card);
        return { status: 200, body: { items, nextCursor: null } };
    }
    if (parts[0] === "slug" && parts[1]) {
        const p = [...state.products.values()].find(
            (item) => item.slug === parts[1] && isPublic(item),
        );
        if (!p) return { status: 404, body: {} };
        return {
            status: 200,
            body: {
                ...p,
                seller: { ...p.seller, ...sellerStats(state, p.seller.id) },
            },
        };
    }
    if (parts[0] === "sellers" && parts[1]) {
        const user = state.users.get(parts[1]);
        if (!user) return { status: 404, body: {} };
        const stats = sellerStats(state, user.id);
        return {
            status: 200,
            body: {
                id: user.id,
                displayName: user.displayName,
                verified: user.kycStatus === 2,
                soldCount: [...state.products.values()].filter(
                    (p) => p.seller.id === user.id && p.status === "sold",
                ).length,
                ...stats,
                ratingReliable: stats.ratingCount >= 3,
                badges: user.kycStatus === 2 ? ["kyc_verified"] : [],
                reviews: sellerReviews(state, user.id).map((r) => ({
                    id: r.id,
                    author: r.reviewerName,
                    rating: r.rating,
                    comment: r.comment,
                    createdAt: r.createdAt,
                })),
            },
        };
    }
    if (uuid.test(parts[0])) {
        const p = state.products.get(parts[0]);
        return p && isPublic(p)
            ? { status: 200, body: p }
            : { status: 404, body: {} };
    }
    return { status: 404, body: {} };
}

let active: MarketState | null = null;
let idle: MarketState | null = null;
export function activateMarket(state: MarketState | null) {
    active = state;
}

/** One server per Playwright worker; it answers for whichever test is running. */
export function startInternalApi(port: number): Promise<Server> {
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
        // Between tests (or while warming up) only the baseline catalogue exists.
        const state = active ?? (idle ??= createMarketState(new Map(), new Map()));
        const result = url.pathname.startsWith("/api/v1/products")
            ? internalProducts(state, url)
            : { status: 404, body: {} };
        response.writeHead(result.status, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        });
        response.end(JSON.stringify(result.body));
    });
    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => resolve(server));
    });
}

type Reply = (status: number, data?: unknown) => Promise<void>;

function orderView(
    order: Order & { _key: string; _reviewedBy: string[] },
    viewerId: string,
): Order {
    const { _key, _reviewedBy, ...rest } = order;
    void _key;
    const role = order.buyerId === viewerId ? "buyer" : "seller";
    const actions: Order["actions"] = [];
    if (role === "buyer") {
        if (["pending", "confirmed"].includes(order.status)) actions.push("cancel");
        if (order.status === "handed_over") actions.push("receive");
        if (["confirmed", "handed_over"].includes(order.status))
            actions.push("dispute");
    } else {
        if (order.status === "pending") actions.push("confirm", "cancel");
        if (order.status === "confirmed") actions.push("handover", "cancel");
        if (["confirmed", "handed_over"].includes(order.status))
            actions.push("dispute");
    }
    return {
        ...rest,
        role,
        buyerCanReceiveAt: null,
        reviewed: _reviewedBy.includes(viewerId),
        actions,
    };
}

/** Browser-facing BFF routes added by modules B, C and D. Returns false when not handled. */
/** Mock of the seller listing-management and saved-search endpoints. */
export async function handleListingManagement(
    state: MarketState,
    method: string,
    path: string,
    body: Record<string, unknown>,
    user: UserProfile | undefined,
    reply: Reply,
): Promise<boolean> {
    const mine = /^\/api\/products\/mine\/([^/]+)\/(stats|bump|renew|price)$/.exec(path);
    if (mine) {
        if (!user) return await reply(401), true;
        const product = state.products.get(mine[1]);
        if (!product || product.seller.id !== user.id)
            return await reply(404), true;
        const nextBump = (state.bumped.get(product.id) ?? 0) + 24 * 3600_000;
        const locked = state.locked.has(product.id);
        const expiresAt = state.expiresAt.get(product.id) ?? null;
        const canBump = !locked && nextBump <= Date.now();
        if (locked && mine[2] !== "stats") {
            await reply(409, { error: "LISTING_LOCKED" });
            return true;
        }
        if (mine[2] === "stats")
            await reply(200, { id: product.id, viewCount: 12, favoriteCount: 3, expiresAt, nextBumpAt: state.bumped.has(product.id) ? new Date(nextBump).toISOString() : null, canBump, canRenew: !locked });
        else if (mine[2] === "bump") {
            if (!canBump) await reply(409, { nextBumpAt: new Date(nextBump).toISOString() });
            else {
                state.bumped.set(product.id, Date.now());
                await reply(200, { id: product.id, bumpedAt: new Date().toISOString(), nextBumpAt: new Date(Date.now() + 24 * 3600_000).toISOString() });
            }
        } else if (mine[2] === "renew") {
            const next = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
            state.expiresAt.set(product.id, next);
            product.status = "published";
            await reply(200, { id: product.id, expiresAt: next });
        }
        else if (typeof body.price === "number" && body.price !== product.price) {
            const previousPrice = product.price;
            product.price = body.price;
            await reply(200, { id: product.id, price: product.price, previousPrice });
        } else await reply(400);
        return true;
    }
    const saved = /^\/api\/saved-searches(?:\/([^/]+))?$/.exec(path);
    if (!saved) return false;
    if (!user) return await reply(401), true;
    const id = saved[1];
    if (method === "GET" && !id) await reply(200, { items: state.savedSearches });
    else if (method === "POST" && !id) {
        const item = { id: crypto.randomUUID(), name: String(body.name), filters: body.filters as Record<string, unknown>, alertEnabled: Boolean(body.alertEnabled), lastAlertAt: null, createdAt: new Date().toISOString() };
        state.savedSearches.unshift(item);
        await reply(201, item);
    } else if (method === "PATCH" && id) {
        const item = state.savedSearches.find((x) => x.id === id);
        if (!item) await reply(404);
        else {
            if (typeof body.alertEnabled === "boolean") item.alertEnabled = body.alertEnabled;
            await reply(200, item);
        }
    } else if (method === "DELETE" && id) {
        state.savedSearches = state.savedSearches.filter((x) => x.id !== id);
        await reply(204);
    } else await reply(404);
    return true;
}

export async function handleMarketRoute(
    state: MarketState,
    method: string,
    path: string,
    search: URLSearchParams,
    body: Record<string, unknown>,
    user: UserProfile | undefined,
    reply: Reply,
): Promise<boolean> {
    const prefix = [
        "/api/favorites",
        "/api/addresses",
        "/api/orders",
        "/api/reviews",
        "/api/moderation",
    ].find((p) => path === p || path.startsWith(`${p}/`));
    if (!prefix) return false;
    const parts = path.slice(prefix.length).split("/").filter(Boolean);

    if (prefix === "/api/reviews") {
        // GET /api/reviews/users/:id is public.
        const target = state.users.get(parts[1] ?? "");
        if (method !== "GET" || parts[0] !== "users" || !target) {
            await reply(404);
            return true;
        }
        const reviews = state.reviews.filter((r) => r.revieweeId === target.id);
        await reply(200, {
            user: { id: target.id, displayName: target.displayName },
            reputation: {
                reviewCount: reviews.length,
                averageRating: reviews.length
                    ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length
                    : null,
                reliable: reviews.length >= 3,
                kycVerified: target.kycStatus === 2,
                badges: target.kycStatus === 2 ? ["kyc_verified"] : [],
            },
            reviews,
        });
        return true;
    }
    if (!user) {
        await reply(401);
        return true;
    }

    if (prefix === "/api/favorites") {
        if (method === "GET" && parts[0] === "ids") {
            await reply(200, { productIds: [...state.favorites] });
        } else if (method === "GET" && !parts.length) {
            await reply(200, {
                items: state.favorites
                    .map((id) => state.products.get(id))
                    .filter((p): p is ApiProduct => Boolean(p))
                    .map((product) => ({
                        id: crypto.randomUUID(),
                        createdAt: new Date().toISOString(),
                        product,
                    })),
                nextCursor: null,
            });
        } else if (method === "PUT" && parts[0]) {
            if (!state.products.has(parts[0])) await reply(404);
            else {
                if (!state.favorites.includes(parts[0]))
                    state.favorites.unshift(parts[0]);
                await reply(200, { productId: parts[0], saved: true });
            }
        } else if (method === "DELETE" && parts[0]) {
            state.favorites = state.favorites.filter((id) => id !== parts[0]);
            await reply(204);
        } else await reply(404);
        return true;
    }

    if (prefix === "/api/addresses") {
        if (method === "GET" && !parts.length) {
            await reply(200, { items: state.addresses });
        } else if (method === "POST" && !parts.length) {
            const address = {
                id: crypto.randomUUID(),
                label: (body.label as string) ?? null,
                recipientName: String(body.recipientName ?? ""),
                phone: String(body.phone ?? ""),
                province: String(body.province ?? ""),
                district: String(body.district ?? ""),
                ward: String(body.ward ?? ""),
                line1: String(body.line1 ?? ""),
                isDefault: Boolean(body.isDefault) || !state.addresses.length,
            };
            if (address.isDefault)
                state.addresses.forEach((a) => (a.isDefault = false));
            state.addresses.push(address);
            await reply(201, address);
        } else if (method === "PATCH" && parts.length === 1) {
            const address = state.addresses.find((a) => a.id === parts[0]);
            if (!address) await reply(404);
            else {
                Object.assign(address, body);
                await reply(200, address);
            }
        } else if (method === "POST" && parts[1] === "default") {
            const address = state.addresses.find((a) => a.id === parts[0]);
            if (!address) await reply(404);
            else {
                state.addresses.forEach((a) => (a.isDefault = a === address));
                await reply(200, address);
            }
        } else if (method === "DELETE" && parts.length === 1) {
            state.addresses = state.addresses.filter((a) => a.id !== parts[0]);
            await reply(204);
        } else await reply(404);
        return true;
    }

    if (prefix === "/api/moderation") {
        if (method === "GET" && parts[0] === "blocks" && parts.length === 1) {
            await reply(200, {
                items: [...state.blocks].map((id) => ({
                    id,
                    displayName: state.users.get(id)?.displayName ?? "",
                    blockedAt: new Date().toISOString(),
                })),
            });
        } else if (parts[0] === "blocks" && parts[1] && method === "POST") {
            state.blocks.add(parts[1]);
            await reply(200, { blocked: true });
        } else if (parts[0] === "blocks" && parts[1] && method === "DELETE") {
            state.blocks.delete(parts[1]);
            await reply(200, { blocked: false });
        } else if (parts[0] === "reports" && method === "POST") {
            state.reports.push({
                targetType: String(body.targetType),
                targetId: String(body.targetId),
                reasonCode: String(body.reasonCode),
            });
            await reply(201, { id: crypto.randomUUID(), status: "open" });
        } else await reply(404);
        return true;
    }

    // /api/orders
    if (method === "POST" && !parts.length) {
        const replay = [...state.orders.values()].find(
            (o) => o._key === body.idempotencyKey,
        );
        if (replay) {
            await reply(200, orderView(replay, user.id));
            return true;
        }
        if (body.paymentMethod !== "cash" || body.fulfillmentMethod !== "meetup") {
            await reply(422, { error: "PAYMENT_METHOD_IN_DEVELOPMENT" });
            return true;
        }
        const product = state.products.get(String(body.productId));
        if (!product || !isPublic(product)) {
            await reply(404);
            return true;
        }
        if (product.seller.id === user.id) {
            await reply(403);
            return true;
        }
        if (state.blocks.has(product.seller.id)) {
            await reply(403, { error: "USER_BLOCKED" });
            return true;
        }
        if (
            typeof body.expectedPrice === "number" &&
            body.expectedPrice !== product.price
        ) {
            await reply(409, { error: "PRICE_CHANGED", currentPrice: product.price });
            return true;
        }
        const pending = [...state.orders.values()].filter(
            (o) => o.buyerId === user.id && o.status === "pending",
        ).length;
        if (pending >= 5) {
            await reply(409, { error: "TOO_MANY_PENDING_ORDERS" });
            return true;
        }
        const holding = [...state.orders.values()].some(
            (o) =>
                o.productId === product.id &&
                ["pending", "confirmed", "handed_over", "disputed"].includes(o.status),
        );
        if (holding) {
            await reply(409, { error: "PRODUCT_RESERVED" });
            return true;
        }
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        const order = {
            id,
            orderCode: `RO-20261221-${id.slice(0, 8).toUpperCase()}`,
            status: "pending" as const,
            role: "buyer" as const,
            product: {
                id: product.id,
                title: product.title,
                price: product.price,
                category: product.category,
                condition: product.condition,
                location: product.location,
                image: product.images[0]?.url ?? null,
                seller: product.seller,
            },
            productId: product.id,
            productSlug: product.slug,
            buyerId: user.id,
            sellerId: product.seller.id,
            itemPrice: product.price,
            shippingFee: 0,
            platformFee: 0,
            amount: 1,
            totalPrice: product.price,
            paymentMethod: "cash" as const,
            paymentStatus: "pending",
            fulfillmentMethod: "meetup" as const,
            recipientName: String(body.recipientName ?? user.displayName),
            recipientPhone: String(body.recipientPhone ?? user.phone),
            meetupLocation: (body.meetupLocation as string) ?? product.location,
            buyerNote: body.note ? [String(body.note)] : [],
            reservationExpiresAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
            confirmedAt: null,
            cancellationReason: null,
            cancelledByRole: null,
            createdAt: now,
            updatedAt: now,
            completedAt: null,
            buyerCanReceiveAt: null,
            reviewed: false,
            actions: [],
            _key: String(body.idempotencyKey),
            _reviewedBy: [] as string[],
        };
        state.orders.set(id, order);
        await reply(201, orderView(order, user.id));
        return true;
    }
    if (method === "GET" && !parts.length) {
        const role = search.get("role") === "seller" ? "seller" : "buyer";
        await reply(
            200,
            [...state.orders.values()]
                .filter((o) => (role === "buyer" ? o.buyerId : o.sellerId) === user.id)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .map((o) => orderView(o, user.id)),
        );
        return true;
    }
    const order = state.orders.get(parts[0] ?? "");
    if (!order || (order.buyerId !== user.id && order.sellerId !== user.id)) {
        await reply(404);
        return true;
    }
    if (method === "GET" && parts.length === 1) {
        await reply(200, orderView(order, user.id));
        return true;
    }
    if (parts[1] === "reviews") {
        if (method === "GET") {
            await reply(200, state.reviews.filter((r) => r.orderId === order.id));
            return true;
        }
        if (order.status !== "completed") {
            await reply(409, { error: "ORDER_NOT_COMPLETED" });
            return true;
        }
        if (order._reviewedBy.includes(user.id)) {
            await reply(409, { error: "REVIEW_EXISTS" });
            return true;
        }
        order._reviewedBy.push(user.id);
        const review = {
            id: crypto.randomUUID(),
            orderId: order.id,
            reviewerId: user.id,
            revieweeId: order.buyerId === user.id ? order.sellerId : order.buyerId,
            reviewerName: user.displayName,
            rating: Number(body.rating),
            comment: String(body.comment ?? ""),
            createdAt: new Date().toISOString(),
        };
        state.reviews.push(review);
        await reply(201, review);
        return true;
    }
    const action = parts[1] as Order["actions"][number];
    if (action === "receive" && order.status === "confirmed") {
        await reply(409, { error: "RECEIVE_NOT_YET_ALLOWED" });
        return true;
    }
    if (method !== "POST" || !orderView(order, user.id).actions.includes(action)) {
        await reply(409, { error: "INVALID_ORDER_STATE" });
        return true;
    }
    const now = new Date().toISOString();
    if (action === "cancel") {
        order.status = "cancelled";
        order.cancelledByRole = order.buyerId === user.id ? "buyer" : "seller";
        order.cancellationReason = (body.reason as string) ?? null;
    } else if (action === "confirm") {
        order.status = "confirmed";
        order.confirmedAt = now;
    } else if (action === "handover") order.status = "handed_over";
    else if (action === "receive") {
        order.status = "completed";
        order.completedAt = now;
        order.paymentStatus = "paid";
        const product = state.products.get(order.productId);
        if (product) product.status = "sold";
    } else if (action === "dispute") order.status = "disputed";
    order.updatedAt = now;
    await reply(200, orderView(order, user.id));
    return true;
}
