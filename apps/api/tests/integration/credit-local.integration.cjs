#!/usr/bin/env node
"use strict";
// Always creates a disposable local cluster; never reads DATABASE_URL from the environment.
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { Pool } = require("pg");

function command(name, args) {
    const result = spawnSync(name, args, { encoding: "utf8", timeout: 30000 });
    if (result.status !== 0)
        throw new Error(
            `${name}: ${result.stderr || result.stdout || result.error}`,
        );
}
async function port() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const p = server.address().port;
            server.close(() => resolve(p));
        });
    });
}
(async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "reown-credit-"));
    const data = path.join(temp, "data");
    let running = false,
        pool,
        db;
    try {
        const p = await port();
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
            `-h 127.0.0.1 -p ${p} -k ${temp}`,
            "-w",
            "start",
        ]);
        running = true;
        process.env.DATABASE_URL = `postgresql://reown_test@127.0.0.1:${p}/postgres`;
        pool = new Pool({ connectionString: process.env.DATABASE_URL });
        const migrations = path.join(__dirname, "../../prisma/migrations");
        let legacyOrderId;
        for (const name of fs.readdirSync(migrations).sort()) {
            const file = path.join(migrations, name, "migration.sql");
            if (!fs.existsSync(file)) continue;
            if (name === "20261201000000_simulated_seller_payouts") {
                const buyerId = randomUUID(),
                    sellerId = randomUUID(),
                    productId = randomUUID();
                legacyOrderId = randomUUID();
                for (const [id, label] of [
                    [buyerId, "buyer"],
                    [sellerId, "seller"],
                ]) {
                    await pool.query(
                        "INSERT INTO users (id, display_name, phone, phone_verified, email, email_verified, password_hash, kyc_status, role, status) VALUES ($1, $2, $3, 1, $4, 1, $5, 0, $6, $7)",
                        [
                            id,
                            label,
                            id,
                            `${id}@example.com`,
                            "test",
                            "user",
                            "active",
                        ],
                    );
                }
                await pool.query(
                    "INSERT INTO products (id, seller_id, category_id, title, description, price, amount, condition, status) VALUES ($1, $2, $3, $4, $5, 73, 1, $6, $7)",
                    [
                        productId,
                        sellerId,
                        "00000000-0000-4000-8000-000000000101",
                        "legacy",
                        "test",
                        "good",
                        "sold",
                    ],
                );
                await pool.query(
                    "INSERT INTO orders (id, order_code, idempotency_key, product_id, buyer_id, seller_id, product_snapshot, item_price, amount, total_price, payment_method, fulfillment_method, recipient_name, recipient_phone, status, confirmed_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 73, 1, 73, 1, 0, $8, $9, $10, $11)",
                    [
                        legacyOrderId,
                        "legacy-order",
                        randomUUID(),
                        productId,
                        buyerId,
                        sellerId,
                        "{}",
                        "buyer",
                        "123",
                        "paid",
                        "2026-01-01T00:00:00Z",
                    ],
                );
                await pool.query(
                    "INSERT INTO credit_purchases (id, user_id, idempotency_key, request_hash, order_id) VALUES ($1, $2, $3, $4, $5)",
                    [
                        randomUUID(),
                        buyerId,
                        randomUUID(),
                        "legacy",
                        legacyOrderId,
                    ],
                );
            }
            await pool.query(fs.readFileSync(file, "utf8"));
        }
        const backfilled = await pool.query(
            "SELECT amount, status, paid_at FROM simulated_seller_payouts WHERE order_id = $1",
            [legacyOrderId],
        );
        assert.equal(backfilled.rowCount, 1);
        assert.equal(backfilled.rows[0].amount, 73);
        assert.equal(backfilled.rows[0].status, "paid");
        assert.ok(backfilled.rows[0].paid_at);
        const { PrismaService } = require("../../dist/prisma/prisma.service");
        const { CreditService } = require("../../dist/credit/credit.service");
        const {
            ProductsService,
        } = require("../../dist/services/products.service");
        db = new PrismaService();
        await db.$connect();
        const credit = new CreditService(db);
        delete process.env.SIMULATED_CREDIT_ENABLED;
        const user = (role) =>
            db.user.create({
                data: {
                    displayName: role,
                    phone: randomUUID(),
                    phoneVerified: 1,
                    email: `${randomUUID()}@example.com`,
                    emailVerified: 1,
                    passwordHash: "test",
                    kycStatus: 0,
                    role,
                    status: "active",
                },
            });
        const [admin, seller, buyer, buyer2] = await Promise.all([
            user("admin"),
            user("seller"),
            user("buyer"),
            user("buyer2"),
        ]);
        const category = await db.category.create({
            data: { name: "test", slug: "test" },
        });
        const product = () =>
            db.product.create({
                data: {
                    sellerId: seller.id,
                    categoryId: category.id,
                    title: "test listing",
                    description: "test",
                    price: 100,
                    amount: 1,
                    condition: "good",
                    status: "published",
                    reviewStatus: "approved",
                    fulfillmentMethods: ["shipping"],
                },
            });
        assert.deepEqual(await credit.wallet(buyer.id), {
            creditLimit: 0,
            outstanding: 0,
            available: 0,
            currency: "VND",
            simulated: true,
        });
        assert.deepEqual(
            await credit.adminWallet(buyer.id),
            await credit.wallet(buyer.id),
        );
        assert.equal(
            await db.creditWallet.count({ where: { userId: buyer.id } }),
            0,
        );
        await assert.rejects(
            credit.adminWallet(randomUUID()),
            (err) => err.getStatus() === 404,
        );
        // Grants and purchases must work when the former feature flag is absent.
        await credit.setLimit(admin.id, buyer.id, 100, 0);
        assert.deepEqual(
            await credit.adminWallet(buyer.id),
            await credit.wallet(buyer.id),
        );
        await credit.setLimit(admin.id, buyer2.id, 100, 0);
        assert.equal(
            await db.auditLog.count({
                where: { action: "credit_limit_set", actorId: admin.id },
            }),
            2,
        );
        const [casUser, casAdmin1, casAdmin2] = await Promise.all([
            user("cas-user"),
            user("admin"),
            user("admin"),
        ]);
        await credit.setLimit(casAdmin1.id, casUser.id, 100, 0);
        const adjustments = await Promise.allSettled([
            credit.setLimit(casAdmin1.id, casUser.id, 120, 100),
            credit.setLimit(casAdmin2.id, casUser.id, 130, 100),
        ]);
        assert.equal(
            adjustments.filter((r) => r.status === "fulfilled").length,
            1,
        );
        assert.equal(
            adjustments.filter(
                (r) => r.status === "rejected" && r.reason.getStatus() === 409,
            ).length,
            1,
        );
        const currentLimit = (await credit.wallet(casUser.id)).creditLimit;
        await assert.rejects(
            credit.setLimit(casAdmin1.id, casUser.id, currentLimit, 100),
            (err) => err.getStatus() === 409,
        );
        assert.equal(
            (await credit.wallet(casUser.id)).creditLimit,
            currentLimit,
        );
        assert.equal(
            await db.auditLog.count({
                where: { action: "credit_limit_set", entityId: casUser.id },
            }),
            2,
        );

        const listing = await product();
        const input = (key) => ({
            productId: listing.id,
            expectedPrice: 100,
            expectedPurchaseVersion: 0,
            idempotencyKey: key,
            installments: 3,
            fulfillment: "shipping",
            recipientName: "Buyer",
            recipientPhone: "123",
            address: "Campus",
        });
        const key = randomUUID();
        const key2 = randomUUID();
        const race = await Promise.allSettled([
            credit.purchase(buyer.id, input(key)),
            credit.purchase(buyer2.id, input(key2)),
        ]);
        assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
        const winner = race[0].status === "fulfilled" ? buyer : buyer2;
        const winnerKey = winner.id === buyer.id ? key : key2;
        const order = race.find((r) => r.status === "fulfilled").value;
        assert.equal(
            (await credit.purchase(winner.id, input(winnerKey))).id,
            order.id,
        );
        assert.equal(
            (await credit.purchaseByKey(winner.id, winnerKey)).id,
            order.id,
        );
        const otherBuyer = winner.id === buyer.id ? buyer2 : buyer;
        await assert.rejects(
            credit.purchaseByKey(otherBuyer.id, winnerKey),
            (err) => err.getStatus() === 404,
        );
        await assert.rejects(
            credit.purchaseByKey(winner.id, randomUUID()),
            (err) => err.getStatus() === 404,
        );
        assert.equal(
            await db.order.count({ where: { productId: listing.id } }),
            1,
        );
        assert.equal(
            (await db.product.findUnique({ where: { id: listing.id } })).status,
            "sold",
        );
        assert.equal(
            (await db.payment.findFirst({ where: { orderId: order.id } }))
                .amount,
            100,
        );
        assert.equal((await credit.wallet(winner.id)).available, 0);
        assert.deepEqual(await credit.adminWallet(winner.id), {
            creditLimit: 100,
            outstanding: 100,
            available: 0,
            currency: "VND",
            simulated: true,
        });
        const sale = (await credit.sales(seller.id))[0];
        assert.equal(sale.recipientName, "Buyer");
        assert.equal(sale.recipientPhone, "123");
        assert.equal(sale.meetupLocation, null);
        assert.deepEqual(sale.deliveryAddress, { address: "Campus" });
        assert.equal(sale.fulfillmentMethod, 1);
        assert.equal(sale.simulatedPayout.amount, 100);
        assert.equal(sale.simulatedPayout.status, "paid");
        assert.ok(sale.simulatedPayout.paidAt);
        assert.equal("installmentPlans" in sale, false);
        assert.equal((await credit.sales(buyer.id)).length, 0);
        assert.equal(
            await db.simulatedSellerPayout.count({
                where: { orderId: order.id },
            }),
            1,
        );
        const plan = order.installmentPlans[0];
        assert.equal(
            plan.installments.reduce((sum, i) => sum + i.principalAmount, 0),
            100,
        );
        assert.equal(
            plan.installments.every((i) => i.paidAt === null),
            true,
        );
        const retries = await Promise.all([
            credit.purchase(winner.id, input(winnerKey)),
            credit.purchase(winner.id, input(winnerKey)),
        ]);
        assert.equal(retries[0].id, order.id);
        assert.equal(retries[1].id, order.id);
        assert.equal(
            await db.simulatedSellerPayout.count({
                where: { orderId: order.id },
            }),
            1,
        );
        await assert.rejects(
            credit.purchase(winner.id, {
                ...input(winnerKey),
                expectedPrice: 99,
            }),
            (err) => err.getStatus() === 409,
        );
        await assert.rejects(
            credit.purchase(winner.id, {
                ...input(winnerKey),
                installments: 6,
            }),
        );
        await assert.rejects(credit.setLimit(admin.id, winner.id, 99, 100));
        assert.equal(
            await db.auditLog.count({
                where: { action: "credit_limit_set", actorId: admin.id },
            }),
            2,
        );
        await assert.rejects(
            credit.repay(winner.id, plan.installments[1].id, randomUUID()),
        );
        await assert.rejects(
            credit.repay(seller.id, plan.installments[0].id, randomUUID()),
        );
        // Even a leftover false setting cannot disable the persisted credit workflow.
        process.env.SIMULATED_CREDIT_ENABLED = "false";
        assert.equal(
            (await credit.purchase(winner.id, input(winnerKey))).id,
            order.id,
        );
        assert.equal((await credit.plans(winner.id)).length, 1);
        assert.equal((await credit.sales(seller.id)).length, 1);
        const ungatedBuyer = await user("ungated-buyer");
        await credit.setLimit(admin.id, ungatedBuyer.id, 100, 0);
        const ungatedListing = await product();
        const ungatedOrder = await credit.purchase(ungatedBuyer.id, {
            ...input(randomUUID()),
            productId: ungatedListing.id,
        });
        assert.equal(ungatedOrder.status, "paid");
        assert.equal(
            (await db.product.findUnique({ where: { id: ungatedListing.id } }))
                .status,
            "sold",
        );
        assert.equal((await credit.wallet(ungatedBuyer.id)).outstanding, 100);
        assert.equal(
            (
                await db.payment.findFirst({
                    where: { orderId: ungatedOrder.id },
                })
            ).provider,
            "simulated_credit",
        );
        assert.equal(
            (
                await db.simulatedSellerPayout.findUnique({
                    where: { orderId: ungatedOrder.id },
                })
            ).amount,
            100,
        );
        assert.equal(ungatedOrder.installmentPlans[0].isSimulated, true);
        const ungatedInstallment =
            ungatedOrder.installmentPlans[0].installments[0];
        await credit.repay(
            ungatedBuyer.id,
            ungatedInstallment.id,
            randomUUID(),
        );
        assert.equal(
            (await credit.wallet(ungatedBuyer.id)).outstanding,
            100 - ungatedInstallment.principalAmount,
        );
        const payKey = randomUUID();
        const paid = await Promise.all([
            credit.repay(winner.id, plan.installments[0].id, payKey),
            credit.repay(winner.id, plan.installments[0].id, payKey),
        ]);
        assert.equal(paid[0].id, paid[1].id);
        assert.equal(
            (await credit.wallet(winner.id)).outstanding,
            100 - plan.installments[0].principalAmount,
        );
        await credit.setLimit(admin.id, winner.id, 90, 100);
        await credit.setLimit(admin.id, winner.id, 100, 90);
        await assert.rejects(
            credit.repay(winner.id, plan.installments[0].id, randomUUID()),
        );
        await assert.rejects(
            credit.repay(winner.id, plan.installments[1].id, payKey),
        );
        for (const installment of plan.installments.slice(1))
            await credit.repay(winner.id, installment.id, randomUUID());
        assert.equal((await credit.wallet(winner.id)).outstanding, 0);
        assert.equal((await credit.plans(winner.id))[0].status, 2);
        const replay = await credit.purchase(winner.id, input(winnerKey));
        assert.equal(replay.installmentPlans[0].status, 2);
        assert.ok(
            replay.installmentPlans[0].installments.every(
                (i) => i.status === "paid",
            ),
        );
        const legacyHash = createHash("sha256")
            .update(
                JSON.stringify([
                    listing.id,
                    3,
                    "meetup",
                    "Buyer",
                    "123",
                    null,
                    "Campus",
                ]),
            )
            .digest("hex");
        await db.creditPurchase.update({
            where: { orderId: order.id },
            data: { requestHash: legacyHash },
        });
        assert.equal(
            (await credit.purchaseByKey(winner.id, winnerKey)).id,
            order.id,
        );
        await assert.rejects(
            credit.purchase(winner.id, input(winnerKey)),
            (err) => err.getStatus() === 409,
        );
        await assert.rejects(
            credit.purchase(winner.id, {
                ...input(winnerKey),
                expectedPrice: 99,
            }),
            (err) => err.getStatus() === 409,
        );
        const [a, b] = await Promise.all([product(), product()]);
        const overspend = await Promise.allSettled([
            credit.purchase(winner.id, {
                ...input(randomUUID()),
                productId: a.id,
            }),
            credit.purchase(winner.id, {
                ...input(randomUUID()),
                productId: b.id,
            }),
        ]);
        assert.equal(
            overspend.filter((r) => r.status === "fulfilled").length,
            1,
        );
        assert.equal((await credit.wallet(winner.id)).outstanding, 100);

        // Hold the product row while changing its price, then let the purchase observe the committed change.
        const priceBuyer = await user("price-buyer");
        await credit.setLimit(admin.id, priceBuyer.id, 200, 0);
        const priceListing = await product();
        const priceKey = randomUUID();
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                "UPDATE products SET price = 120 WHERE id = $1",
                [priceListing.id],
            );
            const priceAttempt = credit.purchase(priceBuyer.id, {
                ...input(priceKey),
                productId: priceListing.id,
            });
            const rejected = assert.rejects(
                priceAttempt,
                (err) =>
                    err.getStatus() === 409 &&
                    err.message === "Product price changed",
            );
            await new Promise((resolve) => setTimeout(resolve, 150));
            await client.query("COMMIT");
            await rejected;
        } finally {
            await client.query("ROLLBACK").catch(() => {});
            client.release();
        }
        assert.equal(
            (await db.product.findUnique({ where: { id: priceListing.id } }))
                .status,
            "published",
        );
        assert.equal(
            await db.order.count({ where: { productId: priceListing.id } }),
            0,
        );
        assert.equal((await credit.wallet(priceBuyer.id)).outstanding, 0);
        const correctedOrder = await credit.purchase(priceBuyer.id, {
            ...input(priceKey),
            productId: priceListing.id,
            expectedPrice: 120,
            expectedPurchaseVersion: 1,
        });
        assert.equal(correctedOrder.totalPrice, 120);

        // A same-price edit and photo-only changes invalidate the displayed version, even within one second.
        const versionBuyer = await user("version-buyer");
        await credit.setLimit(admin.id, versionBuyer.id, 100, 0);
        const versionListing = await product();
        const versionKey = randomUUID();
        const editClient = await pool.connect();
        try {
            await editClient.query("BEGIN");
            await editClient.query(
                "UPDATE products SET description = $1 WHERE id = $2",
                ["same-price edit", versionListing.id],
            );
            const attempted = credit.purchase(versionBuyer.id, {
                ...input(versionKey),
                productId: versionListing.id,
            });
            const rejected = assert.rejects(
                attempted,
                (err) =>
                    err.getStatus() === 409 &&
                    err.message === "Product listing changed",
            );
            await new Promise((resolve) => setTimeout(resolve, 150));
            await editClient.query("COMMIT");
            await rejected;
        } finally {
            await editClient.query("ROLLBACK").catch(() => {});
            editClient.release();
        }
        assert.equal((await credit.wallet(versionBuyer.id)).outstanding, 0);
        assert.equal(
            await db.order.count({ where: { productId: versionListing.id } }),
            0,
        );
        const image = await db.productImage.create({
            data: {
                productId: versionListing.id,
                objectKey: "test-key",
                mimeType: "image/webp",
                sizeBytes: 1,
                sortOrder: 0,
            },
        });
        const withImage = await db.product.findUnique({
            where: { id: versionListing.id },
        });
        assert.equal(withImage.purchaseVersion, 2);
        await db.productImage.delete({ where: { id: image.id } });
        const afterImage = await db.product.findUnique({
            where: { id: versionListing.id },
        });
        assert.equal(afterImage.purchaseVersion, 3);
        const publicListing = await new ProductsService(db, {}, {}).get(
            versionListing.id,
        );
        assert.equal(publicListing.purchaseVersion, 3);
        assert.equal(publicListing.price, 100);
        await assert.rejects(
            credit.purchase(versionBuyer.id, {
                ...input(versionKey),
                productId: versionListing.id,
                expectedPurchaseVersion: 2,
            }),
            (err) => err.getStatus() === 409,
        );
        const versionOrder = await credit.purchase(versionBuyer.id, {
            ...input(versionKey),
            productId: versionListing.id,
            expectedPurchaseVersion: 3,
        });
        assert.equal(versionOrder.totalPrice, 100);
        await assert.rejects(
            credit.purchase(versionBuyer.id, {
                ...input(versionKey),
                productId: versionListing.id,
                expectedPurchaseVersion: 2,
            }),
            (err) => err.getStatus() === 409,
        );

        // Both buyers hold their own wallet locks before order FKs inspect the other seller.
        const [crossA, crossB] = await Promise.all([
            user("cross-a"),
            user("cross-b"),
        ]);
        await Promise.all([
            credit.setLimit(admin.id, crossA.id, 100, 0),
            credit.setLimit(admin.id, crossB.id, 100, 0),
        ]);
        const makeCrossProduct = (sellerId) =>
            db.product.create({
                data: {
                    sellerId,
                    categoryId: category.id,
                    title: "cross listing",
                    description: "test",
                    price: 100,
                    amount: 1,
                    condition: "good",
                    status: "published",
                    reviewStatus: "approved",
                    fulfillmentMethods: ["meetup", "shipping"],
                },
            });
        const [productA, productB] = await Promise.all([
            makeCrossProduct(crossA.id),
            makeCrossProduct(crossB.id),
        ]);
        await pool.query(
            "CREATE FUNCTION credit_test_delay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$; CREATE TRIGGER credit_test_delay BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION credit_test_delay()",
        );
        try {
            const [orderA, orderB] = await Promise.all([
                credit.purchase(crossA.id, {
                    ...input(randomUUID()),
                    productId: productB.id,
                    fulfillment: "shipping",
                    meetupLocation: undefined,
                    address: "123 Campus Road",
                }),
                credit.purchase(crossB.id, {
                    ...input(randomUUID()),
                    productId: productA.id,
                }),
            ]);
            assert.equal(orderA.totalPrice, 100);
            assert.equal(orderB.totalPrice, 100);
            const shippingSale = (await credit.sales(crossB.id))[0];
            assert.deepEqual(shippingSale.deliveryAddress, {
                address: "123 Campus Road",
            });
            assert.equal(shippingSale.fulfillmentMethod, 1);
            assert.equal(shippingSale.meetupLocation, null);
            assert.equal(shippingSale.simulatedPayout.amount, 100);
        } finally {
            await pool.query(
                "DROP TRIGGER credit_test_delay ON orders; DROP FUNCTION credit_test_delay()",
            );
        }
        const lookupBuyer = await user("lookup-buyer");
        await credit.setLimit(admin.id, lookupBuyer.id, 100, 0);
        const lookupListing = await makeCrossProduct(crossA.id);
        const lookupKey = randomUUID();
        const lock = await pool.connect();
        try {
            await lock.query("BEGIN");
            await lock.query(
                "SELECT id FROM products WHERE id = $1 FOR UPDATE",
                [lookupListing.id],
            );
            const pending = credit.purchase(lookupBuyer.id, {
                ...input(lookupKey),
                productId: lookupListing.id,
            });
            await new Promise((resolve) => setTimeout(resolve, 150));
            await assert.rejects(
                credit.purchaseByKey(lookupBuyer.id, lookupKey),
                (err) => err.getStatus() === 404,
            );
            await lock.query("COMMIT");
            const committed = await pending;
            assert.equal(
                (await credit.purchaseByKey(lookupBuyer.id, lookupKey)).id,
                committed.id,
            );
        } finally {
            await lock.query("ROLLBACK").catch(() => {});
            lock.release();
        }
        console.log(
            "PASS simulated credit transactions, idempotency, ownership and concurrent purchase/repayment on isolated PostgreSQL",
        );
    } finally {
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
