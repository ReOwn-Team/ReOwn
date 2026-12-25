#!/usr/bin/env node
"use strict";

// pg parses timestamp-without-time-zone values in the process timezone; match
// Prisma's UTC interpretation so direct SQL and adapter reads are comparable.
process.env.TZ = "UTC";
// These tests assert strict replay revocation; the reuse grace window is covered by unit tests.
process.env.REFRESH_TOKEN_REUSE_GRACE_SECONDS = "0";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { createServer } = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");

const apiDirectory = path.resolve(__dirname, "../..");
const loopbackHost = "127.0.0.1";
const databaseUser = "reown_test";
const prismaApplication = "reown-auth-db-prisma";
const abort = new AbortController();
const hash = (token) => createHash("sha256").update(token).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let temporaryDirectory;
let postgres;
let postgresExit;
let postgresFinished = false;
let postgresOutput = "";
let pool;
let prisma;
let passed = 0;

function killGroup(child, signal) {
    if (!child?.pid) return;
    try {
        process.kill(-child.pid, signal);
    } catch (error) {
        if (error.code !== "ESRCH") throw error;
    }
}

function command(binary, args, timeoutMs = 15000) {
    abort.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const child = spawn(binary, args, {
            cwd: apiDirectory,
            detached: true,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        let failure;
        const capture = (chunk) => {
            output = (output + chunk).slice(-16000);
        };
        child.stdout.on("data", capture);
        child.stderr.on("data", capture);
        const stop = (error) => {
            failure = error;
            killGroup(child, "SIGKILL");
        };
        const onAbort = () => stop(abort.signal.reason);
        const timer = setTimeout(
            () => stop(new Error(`${binary} exceeded ${timeoutMs}ms`)),
            timeoutMs,
        );
        abort.signal.addEventListener("abort", onAbort, { once: true });
        child.once("error", (error) => {
            failure = error;
        });
        child.once("close", (code, signal) => {
            clearTimeout(timer);
            abort.signal.removeEventListener("abort", onAbort);
            if (failure || code !== 0) {
                reject(
                    new Error(
                        `${binary} failed (${code ?? signal}): ${failure?.message ?? ""}\n${output}`,
                    ),
                );
            } else {
                resolve(output);
            }
        });
    });
}

async function bounded(promise, timeoutMs, label) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`${label} exceeded ${timeoutMs}ms`)),
                    timeoutMs,
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function freeLoopbackPort() {
    const probe = createServer();
    try {
        return await bounded(
            new Promise((resolve, reject) => {
                probe.once("error", reject);
                probe.listen(0, loopbackHost, () =>
                    resolve(probe.address().port),
                );
            }),
            2000,
            "Loopback port selection",
        );
    } finally {
        if (probe.listening) {
            await bounded(
                new Promise((resolve, reject) => {
                    probe.close((error) => (error ? reject(error) : resolve()));
                }),
                1000,
                "Loopback port probe shutdown",
            );
        } else {
            probe.close(() => {});
        }
    }
}

async function check(name, action) {
    abort.signal.throwIfAborted();
    await action();
    abort.signal.throwIfAborted();
    passed += 1;
    console.log(`PASS ${name}`);
}

const unauthorized = (error) => error?.getStatus?.() === 401;

async function noUnrevokedFamily(familyId) {
    const result = await pool.query(
        'SELECT count(*)::int AS count FROM "sessions" WHERE "family_id" = $1 AND "revoked_at" IS NULL',
        [familyId],
    );
    assert.equal(
        result.rows[0].count,
        0,
        "Family revocation must be visible to a separate SQL connection",
    );
}

async function sessionRow(id) {
    const result = await pool.query(
        'SELECT * FROM "sessions" WHERE "id" = $1',
        [id],
    );
    assert.equal(
        result.rows.length,
        1,
        "Historical session rows must be retained",
    );
    return result.rows[0];
}

// Hold the same key externally until both real adapter transactions are waiting.
// This exercises lock contention, not merely two promises that might run sequentially.
async function contended(familyId, actions) {
    const blocker = await pool.connect();
    let results;
    let observationError;
    try {
        await blocker.query("BEGIN");
        await blocker.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))::text",
            [familyId],
        );
        results = Promise.allSettled(actions.map((action) => action()));
        const deadline = Date.now() + 2500;
        let queued = false;
        while (Date.now() < deadline) {
            abort.signal.throwIfAborted();
            const waiting = await pool.query(
                `SELECT count(*)::int AS count
                 FROM pg_locks AS locks JOIN pg_stat_activity AS activity USING (pid)
                 WHERE locks.locktype = 'advisory' AND NOT locks.granted
                   AND activity.application_name = $1`,
                [prismaApplication],
            );
            if (waiting.rows[0].count === actions.length) {
                queued = true;
                break;
            }
            await sleep(25);
        }
        assert.ok(
            queued,
            "Both API transactions must queue on the real family advisory lock within 2.5s",
        );
    } catch (error) {
        observationError = error;
    } finally {
        try {
            await blocker.query("ROLLBACK");
        } finally {
            blocker.release();
        }
    }
    const settled = await results;
    if (observationError) throw observationError;
    return settled;
}

const failure = (status, code) => (result) => {
    assert.equal(result.status, "rejected", `Expected a ${status} rejection`);
    assert.equal(
        result.reason?.getStatus?.(),
        status,
        `Expected ${status}, got: ${result.reason?.message}`,
    );
    if (code) assert.equal(result.reason.getResponse().error, code);
};

function fulfilled(result) {
    assert.equal(result.status, "fulfilled", result.reason?.stack);
    return result.value;
}

// Hold one row from outside, then start the actions one at a time, each only
// after the previous one is waiting on a lock. PostgreSQL serves the waiters in
// arrival order, so the winner is the first action.
async function queuedOn(table, id, actions) {
    assert.ok(["users", "products"].includes(table));
    const blocker = await pool.connect();
    const pending = [];
    let observationError;
    try {
        await blocker.query("BEGIN");
        await blocker.query(
            `SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`,
            [id],
        );
        for (const action of actions) {
            pending.push(
                Promise.allSettled([action()]).then((results) => results[0]),
            );
            const deadline = Date.now() + 1500;
            let waiting = 0;
            while (waiting < pending.length && Date.now() < deadline) {
                abort.signal.throwIfAborted();
                await sleep(20);
                waiting = (
                    await pool.query(
                        `SELECT count(*)::int AS count FROM pg_stat_activity
                         WHERE application_name = $1 AND wait_event_type = 'Lock'`,
                        [prismaApplication],
                    )
                ).rows[0].count;
            }
            assert.equal(
                waiting,
                pending.length,
                "Each API transaction must queue on the real row lock",
            );
        }
    } catch (error) {
        observationError = error;
    } finally {
        try {
            await blocker.query("ROLLBACK");
        } finally {
            blocker.release();
        }
    }
    const settled = await Promise.all(pending);
    if (observationError) throw observationError;
    return settled;
}

async function marketplaceChecks(sessions) {
    const load = (file) => require(path.join(apiDirectory, "dist", file));
    const { NotificationsService } = load("notifications/notifications.service.js");
    const { ListingAlertsService } = load("notifications/listing-alerts.service.js");
    const { AccountService } = load("services/account.service.js");
    const { KeywordFilterService } = load("services/keyword-filter.service.js");
    const { ListingManagementService } = load("services/listing-management.service.js");
    const { ModerationService } = load("services/moderation.service.js");
    const { OrdersService } = load("services/orders.service.js");
    const { ReviewsService } = load("services/reviews.service.js");
    const { SavedSearchesService } = load("services/saved-searches.service.js");

    const notifications = new NotificationsService(prisma);
    const keywords = new KeywordFilterService(prisma);
    const moderation = new ModerationService(prisma, keywords, notifications);
    const orders = new OrdersService(prisma, moderation, notifications);
    const reviews = new ReviewsService(prisma, keywords, notifications);
    const searches = new SavedSearchesService(prisma);
    const listings = new ListingManagementService(
        prisma,
        new ListingAlertsService(prisma, notifications, searches),
    );
    // Password checking and attempt counting have their own tests.
    const accounts = new AccountService(
        prisma,
        { verify: async () => true },
        sessions,
        {
            reserve: async () => {},
            release: async () => {},
            clear: async () => {},
        },
        { publish: () => {} },
    );

    const category = await prisma.category.findFirst();
    assert.ok(category, "Migrations must provide listing categories");
    let sequence = 0;
    const account = () => {
        sequence += 1;
        return prisma.user.create({
            data: {
                displayName: `Member ${sequence}`,
                email: `member${sequence}@example.com`,
                phone: `+8491000${String(sequence).padStart(4, "0")}`,
                passwordHash: "test-only-hash",
                phoneVerified: 0,
                emailVerified: 0,
                kycStatus: 0,
                role: "user",
                status: "active",
            },
        });
    };
    const listing = (seller) => {
        sequence += 1;
        return prisma.product.create({
            data: {
                sellerId: seller.id,
                categoryId: category.id,
                title: `Listing ${sequence}`,
                description: "Test listing",
                price: 1000,
                amount: 1,
                condition: "used",
                status: "published",
                slug: `listing-${sequence}`,
                location: "Test",
                fulfillmentMethods: ["meetup"],
            },
        });
    };
    const orderInput = (product, idempotencyKey = randomUUID()) => ({
        idempotencyKey,
        productId: product.id,
        paymentMethod: "cash",
        fulfillmentMethod: "meetup",
    });
    const scene = async () => {
        const seller = await account();
        const buyer = await account();
        const product = await listing(seller);
        return { seller, buyer, product };
    };
    const stock = async (product) =>
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
            .amount;
    const orderCount = (product) =>
        prisma.order.count({ where: { productId: product.id } });
    const inbox = (member, type) =>
        prisma.notification.findMany({ where: { userId: member.id, type } });

    await check(
        "two buyers contending for one listing leave one order and one notice",
        async () => {
            const { seller, buyer, product } = await scene();
            const rival = await account();
            const [first, second] = await queuedOn("products", product.id, [
                () => orders.create(buyer, orderInput(product)),
                () => orders.create(rival, orderInput(product)),
            ]);
            assert.equal(fulfilled(first).status, "pending");
            failure(409, "PRODUCT_RESERVED")(second);
            assert.equal(await orderCount(product), 1);
            assert.equal(await stock(product), 0);
            assert.equal((await inbox(seller, "order_update")).length, 1);
        },
    );

    await check(
        "a concurrently retried checkout returns the same order",
        async () => {
            const { buyer, product } = await scene();
            const input = orderInput(product);
            const results = await queuedOn("products", product.id, [
                () => orders.create(buyer, input),
                () => orders.create(buyer, input),
            ]);
            const [first, second] = results.map(fulfilled);
            assert.equal(first.id, second.id);
            assert.equal(await orderCount(product), 1);
            assert.equal(await stock(product), 0);
        },
    );

    await check(
        "parallel checkouts cannot pass the pending order limit",
        async () => {
            const { seller, buyer, product } = await scene();
            const other = await listing(seller);
            const previous = process.env.MAX_PENDING_ORDERS_PER_BUYER;
            process.env.MAX_PENDING_ORDERS_PER_BUYER = "1";
            try {
                const [first, second] = await queuedOn("users", buyer.id, [
                    () => orders.create(buyer, orderInput(product)),
                    () => orders.create(buyer, orderInput(other)),
                ]);
                fulfilled(first);
                failure(409, "TOO_MANY_PENDING_ORDERS")(second);
                assert.equal(await stock(other), 1);
            } finally {
                if (previous === undefined)
                    delete process.env.MAX_PENDING_ORDERS_PER_BUYER;
                else process.env.MAX_PENDING_ORDERS_PER_BUYER = previous;
            }
        },
    );

    await check(
        "account deletion and checkout are serialized for either party and either order",
        async () => {
            for (const party of ["buyer", "seller"]) {
                for (const deletionFirst of [true, false]) {
                    const current = await scene();
                    const member = current[party];
                    const actions = [
                        () => accounts.deleteAccount(member.id, "unused"),
                        () =>
                            orders.create(
                                current.buyer,
                                orderInput(current.product),
                            ),
                    ];
                    if (!deletionFirst) actions.reverse();
                    const [first, second] = await queuedOn(
                        "users",
                        member.id,
                        actions,
                    );
                    fulfilled(first);
                    if (!deletionFirst) failure(409, "OPEN_ORDERS")(second);
                    else failure(party === "buyer" ? 403 : 404)(second);
                    const row = await prisma.user.findUniqueOrThrow({
                        where: { id: member.id },
                    });
                    assert.equal(
                        row.status,
                        deletionFirst ? "deleted" : "active",
                    );
                    assert.equal(
                        await orderCount(current.product),
                        deletionFirst ? 0 : 1,
                    );
                }
            }
        },
    );

    await check(
        "competing actions on a pending order apply once and restore stock once",
        async () => {
            const cancelled = await scene();
            const one = await orders.create(
                cancelled.buyer,
                orderInput(cancelled.product),
            );
            const [first, second] = await queuedOn(
                "products",
                cancelled.product.id,
                [
                    () => orders.act(cancelled.buyer, one.id, "cancel"),
                    () => orders.act(cancelled.seller, one.id, "cancel"),
                ],
            );
            assert.equal(fulfilled(first).status, "cancelled");
            failure(409, "INVALID_ORDER_STATE")(second);
            assert.equal(await stock(cancelled.product), 1);
            // The order notice plus exactly one cancellation notice.
            assert.equal(
                (await inbox(cancelled.seller, "order_update")).length,
                2,
            );
            assert.equal(
                (await inbox(cancelled.buyer, "order_update")).length,
                0,
            );

            const confirmed = await scene();
            const two = await orders.create(
                confirmed.buyer,
                orderInput(confirmed.product),
            );
            const [confirm, cancel] = await queuedOn(
                "products",
                confirmed.product.id,
                [
                    () => orders.act(confirmed.seller, two.id, "confirm"),
                    () => orders.act(confirmed.buyer, two.id, "cancel"),
                ],
            );
            assert.equal(fulfilled(confirm).status, "confirmed");
            failure(409, "INVALID_ORDER_STATE")(cancel);
            assert.equal(await stock(confirmed.product), 0);
        },
    );

    await check(
        "overlapping expiry sweeps release a reservation once",
        async () => {
            const { buyer, product } = await scene();
            const order = await orders.create(buyer, orderInput(product));
            await prisma.order.update({
                where: { id: order.id },
                data: { reservationExpiresAt: new Date(Date.now() - 60000) },
            });
            const results = await queuedOn("products", product.id, [
                () => orders.releaseAllExpired(),
                () => orders.releaseAllExpired(),
            ]);
            results.forEach(fulfilled);
            assert.equal(await stock(product), 1);
            assert.equal(
                await prisma.auditLog.count({
                    where: { action: "order.expired", entityId: order.id },
                }),
                1,
            );
        },
    );

    await check(
        "a completed order accepts one review per participant under parallel requests",
        async () => {
            const { seller, buyer, product } = await scene();
            const order = await orders.create(buyer, orderInput(product));
            await orders.act(seller, order.id, "confirm");
            await orders.act(seller, order.id, "handover");
            await orders.act(buyer, order.id, "receive");
            const input = { rating: 5, comment: "ok" };
            const results = await Promise.allSettled([
                reviews.create(buyer, order.id, input),
                reviews.create(buyer, order.id, input),
            ]);
            const rejected = results.filter(
                (result) => result.status === "rejected",
            );
            assert.equal(rejected.length, 1);
            failure(409, "REVIEW_EXISTS")(rejected[0]);
            assert.equal((await inbox(seller, "review_received")).length, 1);
        },
    );

    await check(
        "a moderation decision and a seller action on one listing are serialized",
        async () => {
            const admin = await account();
            for (const decisionFirst of [true, false]) {
                const { seller, buyer, product } = await scene();
                const report = await prisma.report.create({
                    data: {
                        reporterId: buyer.id,
                        productId: product.id,
                        reasonCode: "spam",
                        description: "Test report",
                        status: "open",
                    },
                });
                const actions = [
                    () =>
                        moderation.resolve(admin.id, report.id, {
                            decision: "resolved",
                            note: "ok",
                            hideProduct: true,
                        }),
                    () => listings.bump(product.id, seller.id),
                ];
                if (!decisionFirst) actions.reverse();
                const [first, second] = await queuedOn(
                    "products",
                    product.id,
                    actions,
                );
                fulfilled(first);
                if (decisionFirst) failure(409, "LISTING_LOCKED")(second);
                else fulfilled(second);
                const row = await prisma.product.findUniqueOrThrow({
                    where: { id: product.id },
                });
                assert.equal(row.status, "hidden");
                assert.ok(row.moderationLockedAt instanceof Date);
                assert.equal((await inbox(seller, "moderation")).length, 1);
                assert.equal((await inbox(buyer, "moderation")).length, 1);
            }
        },
    );

    await check(
        "two quick price drops send a single alert",
        async () => {
            const { seller, buyer, product } = await scene();
            await prisma.favorite.create({
                data: { userId: buyer.id, productId: product.id },
            });
            const results = await queuedOn("products", product.id, [
                () => listings.changePrice(product.id, seller.id, 900),
                () => listings.changePrice(product.id, seller.id, 800),
            ]);
            results.forEach(fulfilled);
            const alerts = await inbox(buyer, "price_drop");
            assert.equal(alerts.length, 1);
            assert.equal(alerts[0].payload.newPrice, 900);
        },
    );

    await check(
        "parallel saved searches cannot pass the per-account limit",
        async () => {
            const member = await account();
            const input = { name: "search", filters: {}, alertEnabled: false };
            await prisma.savedSearch.createMany({
                data: Array.from({ length: 19 }, () => ({
                    userId: member.id,
                    ...input,
                })),
            });
            const [first, second] = await queuedOn("users", member.id, [
                () => searches.create(member.id, input),
                () => searches.create(member.id, input),
            ]);
            fulfilled(first);
            failure(422)(second);
            assert.equal(
                await prisma.savedSearch.count({
                    where: { userId: member.id },
                }),
                20,
            );
        },
    );

    await check(
        "unread chat notices are merged per conversation by the stored JSON field",
        async () => {
            const member = await account();
            const conversationId = randomUUID();
            const message = {
                recipientId: member.id,
                conversationId,
                senderName: "Member",
                preview: "hello",
            };
            await notifications.notifyMessage(message);
            await notifications.notifyMessage(message);
            await notifications.notifyMessage({
                ...message,
                conversationId: randomUUID(),
            });
            const rows = await inbox(member, "message");
            assert.equal(rows.length, 2);
            assert.equal(
                rows.find(
                    (row) => row.payload.conversationId === conversationId,
                ).payload.count,
                2,
            );
        },
    );
}

async function run() {
    if (process.getuid?.() === 0) {
        throw new Error(
            "Run this test as a non-root user: PostgreSQL initdb refuses root",
        );
    }
    for (const filename of [
        "dist/generated/prisma/client.js",
        "dist/services/sessions.service.js",
    ]) {
        assert.ok(
            fs.existsSync(path.join(apiDirectory, filename)),
            `Missing ${filename}; run npm run build first`,
        );
    }

    temporaryDirectory = fs.mkdtempSync(
        path.join(os.tmpdir(), "reown-auth-db-"),
    );
    fs.chmodSync(temporaryDirectory, 0o700);
    const data = path.join(temporaryDirectory, "data");
    const password = randomBytes(32).toString("base64url");
    const passwordFile = path.join(temporaryDirectory, "initdb-password");
    fs.writeFileSync(passwordFile, password + "\n", {
        mode: 0o600,
        flag: "wx",
    });
    fs.chmodSync(passwordFile, 0o600);
    const port = await freeLoopbackPort();
    abort.signal.throwIfAborted();

    // Every connection uses this newly initialized cluster and random credentials,
    // never an inherited DATABASE_URL or values from .env.
    const databaseUrl = new URL(
        `postgresql://${databaseUser}@${loopbackHost}:${port}/postgres`,
    );
    databaseUrl.password = password;
    databaseUrl.searchParams.set("sslmode", "disable");
    process.env.DATABASE_URL = databaseUrl.toString();
    process.env.DOTENV_CONFIG_OVERRIDE = "false";
    const connection = {
        host: loopbackHost,
        port,
        user: databaseUser,
        password,
        database: "postgres",
        ssl: false,
        max: 8,
        connectionTimeoutMillis: 1000,
        idleTimeoutMillis: 1000,
        query_timeout: 5000,
        options:
            "-c statement_timeout=5000 -c lock_timeout=4000 -c timezone=UTC",
    };

    await command("initdb", [
        "-D",
        data,
        "--username=reown_test",
        "--auth-local=reject",
        "--auth-host=scram-sha-256",
        `--pwfile=${passwordFile}`,
        "--no-locale",
        "--encoding=UTF8",
    ]);
    abort.signal.throwIfAborted();
    postgres = spawn(
        "postgres",
        [
            "-D",
            data,
            "-h",
            loopbackHost,
            "-k",
            "",
            "-p",
            String(port),
            "-c",
            "max_connections=24",
            "-c",
            "shared_buffers=16MB",
        ],
        { detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    const capture = (chunk) => {
        postgresOutput = (postgresOutput + chunk).slice(-16000);
    };
    postgres.stdout.on("data", capture);
    postgres.stderr.on("data", capture);
    postgresExit = new Promise((resolve) => {
        postgres.once("error", (error) => {
            postgresFinished = true;
            resolve({ error });
        });
        postgres.once("close", (code, signal) => {
            postgresFinished = true;
            resolve({ code, signal });
        });
    });
    pool = new Pool({
        ...connection,
        application_name: "reown-auth-db-control",
    });
    // Idle connection errors must not bypass finally and orphan the cluster.
    pool.on("error", (error) => abort.abort(error));
    let ready = false;
    let lastStartupError;
    const startupDeadline = Date.now() + 10000;
    while (Date.now() < startupDeadline) {
        abort.signal.throwIfAborted();
        if (postgresFinished)
            throw new Error(
                `Temporary PostgreSQL exited during startup: ${JSON.stringify(await postgresExit)}`,
            );
        try {
            await pool.query("SELECT 1");
            ready = true;
            break;
        } catch (error) {
            lastStartupError = error;
            await sleep(75);
        }
    }
    assert.ok(
        ready,
        `Temporary PostgreSQL did not start within 10s: ${lastStartupError?.message}`,
    );

    await check(
        "isolated PostgreSQL uses loopback TCP, SCRAM authentication and no Unix sockets",
        async () => {
            assert.equal(
                (await pool.query("SHOW listen_addresses")).rows[0]
                    .listen_addresses,
                loopbackHost,
            );
            assert.equal(
                (await pool.query("SHOW unix_socket_directories")).rows[0]
                    .unix_socket_directories,
                "",
            );
            const address = await pool.query(
                "SELECT host(inet_server_addr()) AS host, inet_server_port() AS port",
            );
            assert.deepEqual(address.rows, [{ host: loopbackHost, port }]);
            const hostRules = await pool.query(
                "SELECT auth_method FROM pg_hba_file_rules WHERE type LIKE 'host%'",
            );
            assert.ok(hostRules.rows.length > 0);
            assert.ok(
                hostRules.rows.every(
                    (rule) => rule.auth_method === "scram-sha-256",
                ),
            );
            assert.equal(fs.statSync(passwordFile).mode & 0o777, 0o600);
        },
    );

    const legacyUserId = randomUUID();
    const legacySessionId = randomUUID();
    const legacyHash = hash("legacy migration fixture, never a refresh grant");
    const legacyExpiry = new Date(
        Math.floor(Date.now() / 1000) * 1000 + 86400000,
    );
    await check(
        "all sorted migrations preserve legacy rows, normalize identifiers and backfill families",
        async () => {
            const directory = path.join(apiDirectory, "prisma/migrations");
            const migrations = fs
                .readdirSync(directory, { withFileTypes: true })
                .filter(
                    (entry) =>
                        entry.isDirectory() &&
                        fs.existsSync(
                            path.join(directory, entry.name, "migration.sql"),
                        ),
                )
                .map((entry) => entry.name)
                .sort();
            assert.ok(migrations.includes("20261026151710_init"));
            assert.ok(
                migrations.includes("20261027000000_unique_user_identifiers"),
            );
            assert.ok(migrations.includes("20261027010000_session_families"));
            for (const migration of migrations) {
                abort.signal.throwIfAborted();
                await pool.query(
                    fs.readFileSync(
                        path.join(directory, migration, "migration.sql"),
                        "utf8",
                    ),
                );
                if (migration === "20261026151710_init") {
                    await pool.query(
                        `INSERT INTO "users" (id, display_name, phone, phone_verified, email, email_verified,
                                          password_hash, kyc_status, role, status)
                     VALUES ($1, 'Legacy User', ' +84901234567 ', 0, '  LeGaCy@Example.COM  ', 0,
                             'test-only-password-hash', 0, 'user', 'active')`,
                        [legacyUserId],
                    );
                    await pool.query(
                        `INSERT INTO "sessions" (id, user_id, refresh_token_hash, expires_at, user_agent, ip_address)
                     VALUES ($1, $2, $3, $4, 'legacy-agent', 123)`,
                        [
                            legacySessionId,
                            legacyUserId,
                            legacyHash,
                            legacyExpiry,
                        ],
                    );
                }
            }
            const users = await pool.query('SELECT * FROM "users"');
            assert.equal(users.rows.length, 1);
            assert.equal(users.rows[0].id, legacyUserId);
            assert.equal(users.rows[0].email, "legacy@example.com");
            assert.equal(users.rows[0].phone, "+84901234567");
            assert.equal(
                users.rows[0].password_hash,
                "test-only-password-hash",
            );
            assert.equal(
                (
                    await pool.query(
                        'SELECT count(*)::int AS count FROM "sessions"',
                    )
                ).rows[0].count,
                1,
            );
            const row = await sessionRow(legacySessionId);
            assert.equal(row.family_id, legacySessionId);
            assert.equal(row.user_id, legacyUserId);
            assert.equal(row.refresh_token_hash, legacyHash);
            assert.equal(row.expires_at.getTime(), legacyExpiry.getTime());
            assert.equal(row.revoked_at, null);
            assert.equal(row.user_agent, "legacy-agent");
            assert.equal(row.ip_address, null);
            const column = await pool.query(
                "SELECT data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'family_id'",
            );
            assert.deepEqual(column.rows, [
                { data_type: "uuid", is_nullable: "NO" },
            ]);
            const index = await pool.query(
                "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'sessions_family_id_index'",
            );
            assert.equal(index.rows.length, 1);
            assert.match(index.rows[0].indexdef, /\(family_id\)/);
        },
    );

    abort.signal.throwIfAborted();
    require("reflect-metadata");
    const { PrismaClient } = require(
        path.join(apiDirectory, "dist/generated/prisma/client.js"),
    );
    const { PrismaPg } = require("@prisma/adapter-pg");
    const { SessionsService, REFRESH_TOKEN_TTL_SECONDS } = require(
        path.join(apiDirectory, "dist/services/sessions.service.js"),
    );
    prisma = new PrismaClient({
        adapter: new PrismaPg({
            ...connection,
            application_name: prismaApplication,
        }),
    });
    await prisma.$connect();
    const sessions = new SessionsService(prisma);
    let first;
    let successor;
    let independent;

    await check(
        "root creation persists only a SHA-256 hash, a UUID family and a 30-day expiry",
        async () => {
            const before = Date.now();
            first = await sessions.create(legacyUserId);
            const after = Date.now();
            assert.equal(REFRESH_TOKEN_TTL_SECONDS, 30 * 24 * 60 * 60);
            assert.ok(
                /^[A-Za-z0-9_-]{43}$/.test(first.refreshToken),
                "Expected a 43-character base64url secret",
            );
            assert.equal(
                Buffer.from(first.refreshToken, "base64url").length,
                32,
            );
            const row = await sessionRow(first.familyId);
            assert.equal(row.id, row.family_id);
            assert.equal(row.user_id, legacyUserId);
            assert.equal(row.refresh_token_hash, hash(first.refreshToken));
            assert.ok(
                !JSON.stringify(row).includes(first.refreshToken),
                "Raw refresh tokens must not be persisted",
            );
            assert.ok(
                first.expiresAt.getTime() >=
                    before + REFRESH_TOKEN_TTL_SECONDS * 1000,
            );
            assert.ok(
                first.expiresAt.getTime() <=
                    after + REFRESH_TOKEN_TTL_SECONDS * 1000,
            );
            // PostgreSQL Timestamp(0) rounds the root's millisecond expiry to seconds.
            assert.ok(
                Math.abs(row.expires_at.getTime() - first.expiresAt.getTime()) <
                    1000,
            );
            await sessions.assertActive(legacyUserId, first.familyId);
            await assert.rejects(
                sessions.assertActive(randomUUID(), first.familyId),
                unauthorized,
            );
            independent = await sessions.create(legacyUserId);
            assert.notEqual(independent.familyId, first.familyId);
        },
    );

    await check(
        "real Prisma advisory-lock SQL rotates atomically with fixed stored expiry and retained history",
        async () => {
            const before = await sessionRow(first.familyId);
            successor = await sessions.rotate(first.refreshToken);
            const old = await sessionRow(first.familyId);
            const current = await prisma.session.findUnique({
                where: { refreshTokenHash: hash(successor.refreshToken) },
            });
            assert.ok(current);
            assert.notEqual(current.id, first.familyId);
            assert.equal(current.familyId, first.familyId);
            assert.equal(current.userId, legacyUserId);
            assert.equal(
                successor.expiresAt.getTime(),
                before.expires_at.getTime(),
            );
            assert.equal(
                current.expiresAt.getTime(),
                before.expires_at.getTime(),
            );
            assert.ok(old.revoked_at instanceof Date);
            assert.ok(old.last_used_at instanceof Date);
            assert.equal(old.refresh_token_hash, hash(first.refreshToken));
            assert.equal(current.revokedAt, null);
            assert.ok(
                !JSON.stringify(current).includes(successor.refreshToken),
            );
            await sessions.assertActive(legacyUserId, first.familyId);
        },
    );

    await check(
        "replay returns 401 after COMMIT of family revocation without affecting a second login",
        async () => {
            await assert.rejects(
                sessions.rotate(first.refreshToken),
                unauthorized,
            );
            await noUnrevokedFamily(first.familyId);
            const revoked = await pool.query(
                'SELECT revoked_at FROM "sessions" WHERE refresh_token_hash = $1',
                [hash(successor.refreshToken)],
            );
            assert.ok(revoked.rows[0].revoked_at instanceof Date);
            await assert.rejects(
                sessions.assertActive(legacyUserId, first.familyId),
                unauthorized,
            );
            await sessions.assertActive(legacyUserId, independent.familyId);
        },
    );

    await check(
        "logout with a historical token invalidates the current family and is idempotent",
        async () => {
            const rotated = await sessions.rotate(independent.refreshToken);
            await sessions.revoke(independent.refreshToken);
            await noUnrevokedFamily(independent.familyId);
            await assert.rejects(
                sessions.assertActive(legacyUserId, independent.familyId),
                unauthorized,
            );
            await assert.rejects(
                sessions.rotate(rotated.refreshToken),
                unauthorized,
            );
            await sessions.revoke(independent.refreshToken);
            await sessions.revoke("malformed");
            await sessions.revoke("_".repeat(43));
        },
    );

    await check(
        "successor insertion failure rolls back old-token revocation in PostgreSQL",
        async () => {
            const root = await sessions.create(legacyUserId);
            await pool.query(
                'ALTER TABLE "sessions" ADD CONSTRAINT auth_db_test_reject_successor CHECK (id = family_id) NOT VALID',
            );
            try {
                await assert.rejects(
                    sessions.rotate(root.refreshToken),
                    (error) => error instanceof Error && !unauthorized(error),
                );
                const row = await sessionRow(root.familyId);
                assert.equal(row.revoked_at, null);
                assert.equal(row.last_used_at, null);
                const count = await pool.query(
                    'SELECT count(*)::int AS count FROM "sessions" WHERE family_id = $1',
                    [root.familyId],
                );
                assert.equal(count.rows[0].count, 1);
            } finally {
                await pool.query(
                    'ALTER TABLE "sessions" DROP CONSTRAINT auth_db_test_reject_successor',
                );
            }
            const valid = await sessions.rotate(root.refreshToken);
            await sessions.revoke(valid.refreshToken);
        },
    );

    await check(
        "two genuinely contending duplicate refreshes yield one grant, one 401 and a revoked family",
        async () => {
            const root = await sessions.create(legacyUserId);
            const results = await contended(root.familyId, [
                () => sessions.rotate(root.refreshToken),
                () => sessions.rotate(root.refreshToken),
            ]);
            const fulfilled = results.filter(
                (result) => result.status === "fulfilled",
            );
            const rejected = results.filter(
                (result) => result.status === "rejected",
            );
            assert.equal(fulfilled.length, 1);
            assert.equal(rejected.length, 1);
            assert.ok(
                unauthorized(rejected[0].reason),
                "The second refresh must fail with 401, not a SQL/adapter error",
            );
            await noUnrevokedFamily(root.familyId);
            const count = await pool.query(
                'SELECT count(*)::int AS count FROM "sessions" WHERE family_id = $1',
                [root.familyId],
            );
            assert.equal(count.rows[0].count, 2);
            await assert.rejects(
                sessions.assertActive(legacyUserId, root.familyId),
                unauthorized,
            );
        },
    );

    await check(
        "contending refresh/logout leave no active family, regardless of operation order",
        async () => {
            for (const reverse of [false, true]) {
                const root = await sessions.create(legacyUserId);
                const actions = [
                    () => sessions.rotate(root.refreshToken),
                    () => sessions.revoke(root.refreshToken),
                ];
                if (reverse) actions.reverse();
                const results = await contended(root.familyId, actions);
                const rotation = results[reverse ? 1 : 0];
                assert.equal(
                    results[reverse ? 0 : 1].status,
                    "fulfilled",
                    "Logout must succeed",
                );
                if (rotation.status === "rejected")
                    assert.ok(unauthorized(rotation.reason));
                await noUnrevokedFamily(root.familyId);
                await assert.rejects(
                    sessions.assertActive(legacyUserId, root.familyId),
                    unauthorized,
                );
            }
        },
    );

    await check(
        "expired and inactive-user refreshes commit revocation before rejecting",
        async () => {
            const expired = await sessions.create(legacyUserId);
            await prisma.session.update({
                where: { id: expired.familyId },
                data: { expiresAt: new Date(Date.now() - 10000) },
            });
            await assert.rejects(
                sessions.rotate(expired.refreshToken),
                unauthorized,
            );
            await noUnrevokedFamily(expired.familyId);
            const inactive = await sessions.create(legacyUserId);
            await prisma.user.update({
                where: { id: legacyUserId },
                data: { status: "inactive" },
            });
            try {
                await assert.rejects(
                    sessions.rotate(inactive.refreshToken),
                    unauthorized,
                );
                await noUnrevokedFamily(inactive.familyId);
            } finally {
                await prisma.user.update({
                    where: { id: legacyUserId },
                    data: { status: "active" },
                });
            }
        },
    );

    await check(
        "concurrent duplicate user identifiers are enforced by the migrated unique index",
        async () => {
            const data = {
                displayName: "Race User",
                email: "race@example.com",
                passwordHash: "test-only-hash",
                phoneVerified: 0,
                emailVerified: 0,
                kycStatus: 0,
                role: "user",
                status: "active",
            };
            const results = await Promise.allSettled([
                prisma.user.create({
                    data: { ...data, phone: "+84909990001" },
                }),
                prisma.user.create({
                    data: { ...data, phone: "+84909990002" },
                }),
            ]);
            assert.equal(
                results.filter((result) => result.status === "fulfilled")
                    .length,
                1,
            );
            const failures = results.filter(
                (result) => result.status === "rejected",
            );
            assert.equal(failures.length, 1);
            assert.equal(failures[0].reason.code, "P2002");
        },
    );

    await marketplaceChecks(sessions);
}

async function cleanup() {
    const errors = [];
    // Closing connections is bounded; PostgreSQL shutdown below also terminates
    // any query that was still in progress when the overall deadline fired.
    const closers = [];
    if (prisma)
        closers.push(bounded(prisma.$disconnect(), 5000, "Prisma disconnect"));
    if (pool) closers.push(bounded(pool.end(), 5000, "pg pool shutdown"));
    for (const result of await Promise.allSettled(closers)) {
        if (result.status === "rejected") errors.push(result.reason);
    }
    if (postgres && !postgresFinished) {
        for (const [signal, timeoutMs] of [
            ["SIGINT", 5000],
            ["SIGQUIT", 3000],
            ["SIGKILL", 1000],
        ]) {
            if (postgresFinished) break;
            try {
                if (signal === "SIGKILL") killGroup(postgres, signal);
                else postgres.kill(signal);
                await bounded(
                    postgresExit,
                    timeoutMs,
                    `PostgreSQL shutdown (${signal})`,
                );
            } catch (error) {
                if (signal === "SIGKILL") errors.push(error);
            }
        }
    }
    if (temporaryDirectory) {
        if (postgres && !postgresFinished) {
            errors.push(
                new Error(
                    `PostgreSQL did not exit; refusing to remove its data directory ${temporaryDirectory}`,
                ),
            );
        } else {
            try {
                fs.rmSync(temporaryDirectory, {
                    recursive: true,
                    force: true,
                    maxRetries: 2,
                    retryDelay: 50,
                });
            } catch (error) {
                errors.push(error);
            }
        }
    }
    if (errors.length)
        throw new AggregateError(errors, "Temporary database cleanup failed");
}

async function main() {
    const onInterrupt = () =>
        abort.abort(new Error("Database test interrupted"));
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onInterrupt);
    // 80s work + <=14s bounded cleanup stays well inside the CI step.
    const timer = setTimeout(
        () =>
            abort.abort(
                new Error("Database test exceeded its 80s work budget"),
            ),
        80000,
    );
    const interrupted = new Promise((_, reject) => {
        abort.signal.addEventListener(
            "abort",
            () => reject(abort.signal.reason),
            { once: true },
        );
    });
    try {
        await Promise.race([run(), interrupted]);
    } catch (error) {
        process.exitCode = 1;
        console.error("FAIL auth database integration:", error);
        if (postgresOutput)
            console.error(
                "Temporary PostgreSQL diagnostics:\n" + postgresOutput,
            );
    } finally {
        clearTimeout(timer);
        try {
            await cleanup();
        } catch (error) {
            process.exitCode = 1;
            console.error("FAIL cleanup:", error);
        }
        process.removeListener("SIGINT", onInterrupt);
        process.removeListener("SIGTERM", onInterrupt);
    }
    if (!process.exitCode)
        console.log(
            `PASS ${passed} real-PostgreSQL checks; temporary cluster stopped and removed`,
        );
}

main().catch((error) => {
    process.exitCode = 1;
    console.error("FAIL runner:", error);
});
