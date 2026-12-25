#!/usr/bin/env node
"use strict";
// This test creates and destroys its own loopback-only PostgreSQL cluster; it never uses the environment DATABASE_URL.
require("reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { Pool } = require("pg");
const { Test } = require("@nestjs/testing");
const { VersioningType } = require("@nestjs/common");
function command(name, args) {
    const result = spawnSync(name, args, { encoding: "utf8", timeout: 30000 });
    if (result.status !== 0)
        throw new Error(
            `${name}: ${result.stderr || result.stdout || result.error}`,
        );
}
async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}
(async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "reown-marketplace-"));
    const data = path.join(temp, "data");
    let running = false,
        pool,
        db,
        app;
    try {
        const port = await freePort();
        command("initdb", [
            "-D",
            data,
            "-U",
            "reown_test",
            "-A",
            "trust",
            "--no-locale",
        ]);
        command("pg_ctl", [
            "-D",
            data,
            "-l",
            path.join(temp, "postgres.log"),
            "-o",
            `-h 127.0.0.1 -p ${port} -k ${temp}`,
            "-w",
            "start",
        ]);
        running = true;
        process.env.DATABASE_URL = `postgresql://reown_test@127.0.0.1:${port}/postgres`;
        pool = new Pool({ connectionString: process.env.DATABASE_URL });
        const migrations = path.join(__dirname, "../../prisma/migrations");
        for (const name of fs.readdirSync(migrations).sort()) {
            const file = path.join(migrations, name, "migration.sql");
            if (fs.existsSync(file))
                await pool.query(fs.readFileSync(file, "utf8"));
        }
        await pool.query(
            "CREATE ROLE marketplace_untrusted NOLOGIN; GRANT USAGE ON SCHEMA public TO marketplace_untrusted; GRANT SELECT ON marketplace_offers, marketplace_conversations, marketplace_messages, marketplace_shipments TO marketplace_untrusted; GRANT SELECT, INSERT, UPDATE, DELETE ON orders, payments, installment_plans, installments, credit_wallets, credit_purchases, credit_repayments, simulated_seller_payouts TO marketplace_untrusted; CREATE POLICY deliberately_permissive ON credit_wallets FOR ALL TO marketplace_untrusted USING (true) WITH CHECK (true)",
        );
        const { PrismaService } = require("../../dist/prisma/prisma.service");
        const {
            MarketplaceService,
        } = require("../../dist/marketplace/marketplace.service");
        const {
            MarketplaceController,
        } = require("../../dist/marketplace/marketplace.controller");
        const { CreditService } = require("../../dist/credit/credit.service");
        const {
            CreditController,
        } = require("../../dist/credit/credit.controller");
        const {
            AccessTokenGuard,
        } = require("../../dist/guards/access-token.guard");
        const {
            AccessTokenProvider,
        } = require("../../dist/providers/access-token.provider");
        const {
            SessionsService,
        } = require("../../dist/services/sessions.service");
        const { UsersService } = require("../../dist/services/users.service");
        db = new PrismaService();
        await db.$connect();
        const user = (role) =>
            db.user.create({
                data: {
                    displayName: role,
                    phone: randomUUID(),
                    phoneVerified: 1,
                    email: `${randomUUID()}@example.test`,
                    emailVerified: 1,
                    passwordHash: "test",
                    kycStatus: 0,
                    role: "user",
                    status: "active",
                },
            });
        const [seller, buyer, other, flooder] = await Promise.all([
            user("seller"),
            user("buyer"),
            user("other"),
            user("flooder"),
        ]);
        const category = await db.category.create({
            data: { name: "Test", slug: randomUUID() },
        });
        const product = () =>
            db.product.create({
                data: {
                    sellerId: seller.id,
                    categoryId: category.id,
                    title: "Test product",
                    description: "Description",
                    price: 100,
                    amount: 1,
                    condition: "good",
                    status: "published",
                    reviewStatus: "approved",
                    fulfillmentMethods: ["shipping"],
                },
            });
        await db.creditWallet.createMany({
            data: [
                { userId: buyer.id, creditLimit: 10000 },
                { userId: other.id, creditLimit: 10000 },
            ],
        });
        const module = await Test.createTestingModule({
            controllers: [MarketplaceController, CreditController],
            providers: [
                MarketplaceService,
                CreditService,
                AccessTokenGuard,
                { provide: PrismaService, useValue: db },
                {
                    provide: AccessTokenProvider,
                    useValue: {
                        verify: (token) => {
                            if (
                                ![
                                    seller.id,
                                    buyer.id,
                                    other.id,
                                    flooder.id,
                                ].includes(token)
                            )
                                throw new Error("invalid token");
                            return { userId: token, familyId: "test" };
                        },
                    },
                },
                {
                    provide: SessionsService,
                    useValue: { assertActive: async () => {} },
                },
                {
                    provide: UsersService,
                    useValue: {
                        findActiveProfile: async (id) => ({ id, role: "user" }),
                    },
                },
            ],
        }).compile();
        app = module.createNestApplication({ logger: false });
        app.enableVersioning({
            type: VersioningType.URI,
            prefix: "api/v",
            defaultVersion: "1",
        });
        await app.listen(0, "127.0.0.1");
        const base = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
        async function request(method, route, actor, body) {
            const response = await fetch(base + route, {
                method,
                headers: {
                    ...(actor ? { authorization: `Bearer ${actor}` } : {}),
                    ...(body === undefined
                        ? {}
                        : { "content-type": "application/json" }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return {
                status: response.status,
                body: await response.json(),
                headers: response.headers,
            };
        }
        const post = (route, actor, body) =>
            request("POST", route, actor, body);
        const get = (route, actor) => request("GET", route, actor);
        const listing = await product();
        assert.equal((await get("/marketplace/orders")).status, 401);
        const created = await post("/marketplace/conversations", buyer.id, {
            productId: listing.id,
        });
        assert.equal(created.status, 200);
        const conversation = created.body.id;
        assert.equal(
            (
                await post("/marketplace/conversations", buyer.id, {
                    productId: listing.id,
                })
            ).body.id,
            conversation,
        );
        assert.equal(
            (
                await post("/marketplace/conversations", seller.id, {
                    productId: listing.id,
                })
            ).status,
            400,
        );
        assert.equal(
            (
                await get(
                    `/marketplace/conversations/${conversation}/messages`,
                    other.id,
                )
            ).status,
            404,
        );
        const messageId = randomUUID(),
            messageRoute = `/marketplace/conversations/${conversation}/messages`;
        assert.equal(
            (
                await post(messageRoute, other.id, {
                    id: randomUUID(),
                    body: "hello",
                })
            ).status,
            404,
        );
        for (const body of [
            "call 090 123 4567",
            "name@example.com",
            "my bank account",
            "số tài khoản",
            "https://example.com",
            "٠٩٠١٢٣٤٥٦٧",
            "090\u200b123\u200d4567",
            "z\u200ba\u200bl\u200bo",
            "x".repeat(2001),
            "  ",
        ])
            assert.equal(
                (await post(messageRoute, buyer.id, { id: randomUUID(), body }))
                    .status,
                400,
                body,
            );
        assert.equal(
            (
                await post(messageRoute, buyer.id, {
                    id: messageId,
                    body: "Sản phẩm còn không?",
                })
            ).status,
            200,
        );
        assert.equal(
            (
                await post(messageRoute, buyer.id, {
                    id: messageId,
                    body: "Sản phẩm còn không?",
                })
            ).status,
            200,
        );
        assert.equal(
            (
                await post(messageRoute, buyer.id, {
                    id: messageId,
                    body: "Khác",
                })
            ).status,
            409,
        );
        assert.equal((await get(messageRoute, seller.id)).body.length, 1);
        assert.equal(
            (
                await post(messageRoute, seller.id, {
                    id: randomUUID(),
                    body: "Ngày 03/12/2026",
                })
            ).status,
            200,
        );
        const fragmentId = randomUUID();
        assert.equal(
            (
                await post(messageRoute, seller.id, {
                    id: fragmentId,
                    body: "٠٩٠",
                })
            ).status,
            200,
        );
        assert.equal(
            (
                await post(messageRoute, seller.id, {
                    id: randomUUID(),
                    body: "١٢٣",
                })
            ).status,
            200,
        );
        assert.equal(
            (
                await post(messageRoute, seller.id, {
                    id: randomUUID(),
                    body: "٤٥٦٧",
                })
            ).status,
            400,
        );
        assert.equal(
            (
                await post(messageRoute, seller.id, {
                    id: fragmentId,
                    body: "٠٩٠",
                })
            ).status,
            200,
        );
        const sent = await Promise.all(
            Array.from({ length: 22 }, () =>
                post(messageRoute, buyer.id, {
                    id: randomUUID(),
                    body: "Còn hàng không?",
                }),
            ),
        );
        assert.equal(sent.filter((r) => r.status === 200).length, 19);
        assert.equal(sent.filter((r) => r.status === 429).length, 3);
        assert.equal(
            sent.find((r) => r.status === 429).headers.get("retry-after"),
            "60",
        );
        const offerId = randomUUID(),
            offerBody = { id: offerId, productId: listing.id, amount: 75 };
        assert.equal(
            (await post("/marketplace/offers", buyer.id, offerBody)).status,
            200,
        );
        const untrusted = await pool.connect();
        try {
            await untrusted.query("SET ROLE marketplace_untrusted");
            assert.equal(
                (await untrusted.query("SELECT * FROM marketplace_offers"))
                    .rowCount,
                0,
            );
            assert.equal(
                (await untrusted.query("SELECT * FROM marketplace_messages"))
                    .rowCount,
                0,
            );
        } finally {
            await untrusted.query("RESET ROLE");
            untrusted.release();
        }
        assert.equal(
            (await post("/marketplace/offers", buyer.id, offerBody)).status,
            200,
        );
        assert.equal(
            (
                await post("/marketplace/offers", buyer.id, {
                    ...offerBody,
                    amount: 70,
                })
            ).status,
            409,
        );
        assert.equal(
            (
                await post(
                    `/marketplace/offers/${offerId}/decision`,
                    other.id,
                    { decision: "accepted" },
                )
            ).status,
            404,
        );
        assert.equal(
            (
                await post(
                    `/marketplace/offers/${offerId}/decision`,
                    seller.id,
                    { decision: "accepted" },
                )
            ).body.status,
            "accepted",
        );
        assert.equal(
            (await db.product.findUnique({ where: { id: listing.id } })).status,
            "published",
        );
        const offerDetail = await get(
            `/marketplace/offers/${offerId}`,
            buyer.id,
        );
        assert.equal(offerDetail.status, 200);
        assert.equal(offerDetail.headers.get("cache-control"), "no-store");
        assert.deepEqual(
            offerDetail.body,
            (await get(`/marketplace/offers/${offerId}`, seller.id)).body,
        );
        assert.equal(offerDetail.body.status, "accepted");
        assert.equal(offerDetail.body.amount, 75);
        assert.equal(
            (await get(`/marketplace/offers/${offerId}`, other.id)).status,
            404,
        );
        assert.equal(
            (await get(`/marketplace/offers/${randomUUID()}`, buyer.id)).status,
            404,
        );
        assert.equal((await get(`/marketplace/offers/${offerId}`)).status, 401);
        assert.equal(
            (await get("/marketplace/offers/not-a-uuid", buyer.id)).status,
            400,
        );
        assert.equal(
            (await get("/marketplace/offers?productId=not-a-uuid", buyer.id))
                .status,
            400,
        );
        const key = randomUUID();
        const purchase = {
            productId: listing.id,
            expectedPrice: 100,
            expectedPurchaseVersion: listing.purchaseVersion,
            offerId,
            idempotencyKey: key,
            installments: 3,
            fulfillment: "shipping",
            recipientName: "Buyer",
            recipientPhone: "123",
            address: "Street",
        };
        assert.equal(
            (
                await post("/credit/purchases", other.id, {
                    ...purchase,
                    idempotencyKey: randomUUID(),
                })
            ).status,
            409,
        );
        assert.equal(
            (
                await post("/credit/purchases", buyer.id, {
                    ...purchase,
                    fulfillment: "meetup",
                    address: undefined,
                    meetupLocation: "Campus",
                })
            ).status,
            400,
        );
        const attempts = await Promise.all([
            post("/credit/purchases", buyer.id, purchase),
            post("/credit/purchases", buyer.id, purchase),
        ]);
        assert.deepEqual(
            attempts.map((r) => r.status),
            [200, 200],
        );
        assert.equal(attempts[0].body.id, attempts[1].body.id);
        assert.equal(attempts[0].body.totalPrice, 75);
        const order = attempts[0].body.id;
        assert.equal(
            (await db.creditWallet.findUnique({ where: { userId: buyer.id } }))
                .outstanding,
            75,
        );
        assert.equal(
            (await db.order.findUnique({ where: { id: order } }))
                .marketplaceOfferId,
            offerId,
        );
        assert.equal(
            (await get(`/marketplace/orders/${order}`, other.id)).status,
            404,
        );
        assert.equal(
            (await get(`/marketplace/orders/${order}`, seller.id)).body
                .totalPrice,
            75,
        );
        assert.equal(
            (await get(`/marketplace/orders`, buyer.id)).body.length,
            1,
        );
        assert.equal(
            (
                await post(`/marketplace/orders/${order}/shipment`, buyer.id, {
                    carrier: "Carrier",
                    trackingNumber: "ABC",
                })
            ).status,
            404,
        );
        assert.equal(
            (await post(`/marketplace/orders/${order}/delivery`, buyer.id))
                .status,
            409,
        );
        const shipping = { carrier: "Carrier", trackingNumber: "ABC" };
        const shipmentResults = await Promise.all([
            post(`/marketplace/orders/${order}/shipment`, seller.id, shipping),
            post(`/marketplace/orders/${order}/shipment`, seller.id, shipping),
        ]);
        assert.deepEqual(
            shipmentResults.map((r) => r.status),
            [200, 200],
        );
        assert.equal(
            (
                await post(`/marketplace/orders/${order}/shipment`, seller.id, {
                    ...shipping,
                    trackingNumber: "OTHER",
                })
            ).status,
            409,
        );
        assert.equal(
            (await post(`/marketplace/orders/${order}/delivery`, seller.id))
                .status,
            404,
        );
        const delivery = await post(
            `/marketplace/orders/${order}/delivery`,
            buyer.id,
        );
        assert.equal(delivery.body.status, "delivered");
        assert.equal(
            (await post(`/marketplace/orders/${order}/delivery`, buyer.id)).body
                .deliveredAt,
            delivery.body.deliveredAt,
        );
        const stale = await product(),
            staleId = randomUUID();
        await post("/marketplace/offers", buyer.id, {
            id: staleId,
            productId: stale.id,
            amount: 70,
        });
        await post(`/marketplace/offers/${staleId}/decision`, seller.id, {
            decision: "accepted",
        });
        await db.product.update({
            where: { id: stale.id },
            data: { title: "Changed" },
        });
        assert.equal(
            (
                await post("/credit/purchases", buyer.id, {
                    ...purchase,
                    productId: stale.id,
                    offerId: staleId,
                    expectedPurchaseVersion: stale.purchaseVersion + 1,
                    idempotencyKey: randomUUID(),
                })
            ).status,
            409,
        );
        const rejectedListing = await product(),
            rejectedId = randomUUID();
        await post("/marketplace/offers", buyer.id, {
            id: rejectedId,
            productId: rejectedListing.id,
            amount: 65,
        });
        assert.equal(
            (
                await post(
                    `/marketplace/offers/${rejectedId}/decision`,
                    seller.id,
                    { decision: "rejected" },
                )
            ).body.status,
            "rejected",
        );
        assert.equal(
            (
                await post(
                    `/marketplace/offers/${rejectedId}/decision`,
                    seller.id,
                    { decision: "accepted" },
                )
            ).status,
            409,
        );
        assert.equal(
            (
                await post("/credit/purchases", buyer.id, {
                    ...purchase,
                    productId: rejectedListing.id,
                    offerId: rejectedId,
                    expectedPurchaseVersion: rejectedListing.purchaseVersion,
                    idempotencyKey: randomUUID(),
                })
            ).status,
            409,
        );
        const raceListing = await product();
        const raceBody = {
            ...purchase,
            productId: raceListing.id,
            offerId: undefined,
            expectedPurchaseVersion: raceListing.purchaseVersion,
        };
        const race = await Promise.all([
            post("/credit/purchases", buyer.id, {
                ...raceBody,
                idempotencyKey: randomUUID(),
            }),
            post("/credit/purchases", other.id, {
                ...raceBody,
                idempotencyKey: randomUUID(),
            }),
        ]);
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
        assert.equal(
            await db.order.count({ where: { productId: raceListing.id } }),
            1,
        );
        const floodListing = await product();
        const offerRequests = Array.from({ length: 12 }, () => ({
            id: randomUUID(),
            productId: floodListing.id,
            amount: 70,
        }));
        const flood = await Promise.all(
            offerRequests.map((body) =>
                post("/marketplace/offers", flooder.id, body),
            ),
        );
        assert.equal(
            flood.filter((result) => result.status === 200).length,
            10,
        );
        assert.equal(flood.filter((result) => result.status === 429).length, 2);
        assert.equal(
            flood
                .find((result) => result.status === 429)
                .headers.get("retry-after"),
            "60",
        );
        const acceptedRequest =
            offerRequests[flood.findIndex((result) => result.status === 200)];
        assert.equal(
            (await post("/marketplace/offers", flooder.id, acceptedRequest))
                .status,
            200,
        );
        assert.equal(
            (
                await post("/marketplace/offers", flooder.id, {
                    ...acceptedRequest,
                    amount: 71,
                })
            ).status,
            409,
        );
        await pool.query(
            "UPDATE marketplace_offers SET created_at = created_at - interval '2 minutes' WHERE buyer_id = $1",
            [flooder.id],
        );
        const secondBatch = await Promise.all(
            Array.from({ length: 10 }, () =>
                post("/marketplace/offers", flooder.id, {
                    id: randomUUID(),
                    productId: floodListing.id,
                    amount: 71,
                }),
            ),
        );
        assert.equal(
            secondBatch.filter((result) => result.status === 200).length,
            10,
        );
        await pool.query(
            "UPDATE marketplace_offers SET created_at = created_at - interval '2 minutes' WHERE buyer_id = $1",
            [flooder.id],
        );
        assert.equal(
            (
                await post("/marketplace/offers", flooder.id, {
                    id: randomUUID(),
                    productId: floodListing.id,
                    amount: 72,
                })
            ).status,
            409,
        );
        assert.equal(
            (await post("/marketplace/offers", flooder.id, acceptedRequest))
                .status,
            200,
        );
        assert.equal(
            (
                await post(
                    `/marketplace/offers/${acceptedRequest.id}/decision`,
                    seller.id,
                    { decision: "rejected" },
                )
            ).status,
            200,
        );
        assert.equal(
            (
                await post("/marketplace/offers", flooder.id, {
                    id: randomUUID(),
                    productId: floodListing.id,
                    amount: 72,
                })
            ).status,
            200,
        );
        assert.equal(
            (
                await get(
                    `/marketplace/offers?before=${acceptedRequest.id}`,
                    other.id,
                )
            ).status,
            404,
        );
        assert.equal(
            (await get("/marketplace/offers?limit=101", seller.id)).status,
            400,
        );
        const seen = [];
        let cursor = "";
        do {
            const page = await get(
                `/marketplace/offers?role=seller&status=pending&limit=7${cursor ? `&before=${cursor}` : ""}`,
                seller.id,
            );
            assert.equal(page.status, 200);
            assert.ok(
                page.body.every(
                    (row) =>
                        row.sellerId === seller.id && row.status === "pending",
                ),
            );
            seen.push(...page.body);
            cursor =
                page.body.length === 7
                    ? page.body[page.body.length - 1].id
                    : "";
        } while (cursor);
        assert.equal(new Set(seen.map((row) => row.id)).size, seen.length);
        assert.equal(
            seen.filter((row) => row.buyerId === flooder.id).length,
            20,
        );
        await pool.query(
            "UPDATE marketplace_offers SET created_at = created_at - interval '2 minutes' WHERE buyer_id = $1",
            [flooder.id],
        );
        await db.product.update({
            where: { id: floodListing.id },
            data: { title: "Changed to invalidate offers" },
        });
        assert.equal(
            (
                await post("/marketplace/offers", flooder.id, {
                    id: randomUUID(),
                    productId: floodListing.id,
                    amount: 73,
                })
            ).status,
            200,
        );
        for (const table of [
            "orders",
            "payments",
            "installment_plans",
            "installments",
            "credit_wallets",
            "credit_purchases",
            "simulated_seller_payouts",
        ]) {
            assert.ok(
                (await pool.query(`SELECT * FROM ${table} LIMIT 1`)).rowCount >
                    0,
                table,
            );
        }
        // Exercise lookup beyond the first default 100-offer page without bypassing participant checks.
        await db.marketplaceOffer.createMany({
            data: Array.from({ length: 101 }, () => ({
                id: randomUUID(),
                productId: floodListing.id,
                buyerId: flooder.id,
                sellerId: seller.id,
                amount: 70,
                purchaseVersion: 0,
                status: "rejected",
                createdAt: new Date("2099-01-01T00:00:00Z"),
            })),
        });
        const crowded = await get("/marketplace/offers", seller.id);
        assert.equal(crowded.body.length, 100);
        assert.ok(!crowded.body.some((row) => row.id === offerId));
        assert.equal(
            (await get(`/marketplace/offers/${offerId}`, buyer.id)).body.status,
            "accepted",
        );
        assert.equal(
            (await get(`/marketplace/offers/${offerId}`, other.id)).status,
            404,
        );
        const targetPage = await get(
            `/marketplace/offers?productId=${listing.id}&role=seller&status=accepted&limit=2`,
            seller.id,
        );
        assert.equal(targetPage.status, 200);
        assert.deepEqual(
            targetPage.body.map((row) => row.id),
            [offerId],
        );
        assert.deepEqual(
            (await get(`/marketplace/offers?productId=${listing.id}`, other.id))
                .body,
            [],
        );
        const filtered = [];
        let filteredCursor = "";
        do {
            const page = await get(
                `/marketplace/offers?productId=${floodListing.id}&role=seller&status=rejected&limit=17${filteredCursor ? `&before=${filteredCursor}` : ""}`,
                seller.id,
            );
            assert.equal(page.status, 200);
            assert.ok(
                page.body.every(
                    (row) =>
                        row.productId === floodListing.id &&
                        row.status === "rejected",
                ),
            );
            filtered.push(...page.body);
            filteredCursor =
                page.body.length === 17
                    ? page.body[page.body.length - 1].id
                    : "";
        } while (filteredCursor);
        assert.equal(filtered.length, 102);
        assert.equal(new Set(filtered.map((row) => row.id)).size, 102);
        const untrustedFinancial = await pool.connect();
        try {
            await untrustedFinancial.query("SET ROLE marketplace_untrusted");
            for (const table of [
                "orders",
                "payments",
                "installment_plans",
                "installments",
                "credit_wallets",
                "credit_purchases",
                "credit_repayments",
                "simulated_seller_payouts",
            ]) {
                assert.equal(
                    (await untrustedFinancial.query(`SELECT * FROM ${table}`))
                        .rowCount,
                    0,
                    table,
                );
                assert.equal(
                    (await untrustedFinancial.query(`DELETE FROM ${table}`))
                        .rowCount,
                    0,
                    table,
                );
            }
            await assert.rejects(
                untrustedFinancial.query(
                    "INSERT INTO credit_wallets(user_id, credit_limit, outstanding) VALUES ($1, 0, 0)",
                    [flooder.id],
                ),
                (error) => error.code === "42501",
            );
        } finally {
            await untrustedFinancial.query("RESET ROLE");
            untrustedFinancial.release();
        }
        console.log(
            "PASS isolated PostgreSQL marketplace, abuse limits, pagination, RLS and concurrent checkout",
        );
    } finally {
        if (app) await app.close();
        if (db) await db.$disconnect();
        if (pool) await pool.end();
        if (running)
            command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
        fs.rmSync(temp, { recursive: true, force: true });
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
