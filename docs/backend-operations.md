# Backend operations and Redis policy

Scope: current single-machine MVP; no production-capacity or external-provider availability claim.

## Runtime ownership

PostgreSQL remains authoritative for users, session revocation, listings, order/credit records and inspection job reconciliation. Redis is not a replacement for transactions or participant/owner checks.

| Component | Redis responsibility | Failure policy |
|---|---|---|
| API `RedisService` (node-redis) | OTP/reset atomic updates, shared auth rate limits | Configured connection fails startup if unavailable; commands fail closed with sanitized 503, offline queue disabled, 2s command deadline. Reconnect after an established connection drops. |
| BFF server-session store | Server-side credentials/session coordination | Separate process/client; preserve its existing locks, absolute TTL and failure policy. API refactors do not replace it. |
| Inspection producer (ioredis/BullMQ) | Enqueue persisted work with stable job IDs | No offline command queue; 2s command deadline, bounded per-request retries. Reconcile again on reconnect or timer; PostgreSQL retains pending work. |
| Inspection worker | Blocking queue consumption | Retains blocking-compatible retry policy and PostgreSQL claim checks. This is at-least-once recovery, not an exactly-once guarantee. |
| Business-read cache | None currently | Do not add caching until a measured public-read hotspot has a bounded key space, TTL and mutation invalidation policy. Never cache wallet/role/revocation to hide read costs. |

`REDIS_URL` accepts validated `redis://` or `rediss://` URLs, optional encoded credentials and a numeric database path. Unknown query/fragment configuration is rejected. Errors must not contain connection strings or credentials. `REDIS_KEY_PREFIX=tenant` and `tenant:` both use `tenant:`; inspection adds `inspection` to that normalized namespace. A deployment previously using an unnormalized worker prefix must allow PostgreSQL reconciliation to repopulate work in the corrected namespace; old Redis queue keys are not deleted automatically.

The Redis deployment should use persistence and `noeviction` for security/session state. Do not change the eviction policy just to accommodate an optional cache. Separate clients are intentional: request commands and blocking workers do not share retry requirements. No new Redis service, cache framework or queue technology was added.

## Health and bounded waits

- `GET /api/v1/health`: process liveness, unchanged, including during a dependency outage.
- `GET /api/v1/health/ready`: 200 only when PostgreSQL probe and Redis ping succeed; otherwise sanitized 503 with dependency names and up/down status. Missing Redis means not ready for the auth-enabled application. This probe does not verify email, object storage, inspection provider delivery or background job progress.
- PostgreSQL adapter bounds pool checkout/connect wait at 2 seconds and statement execution at 5 seconds. Prisma transaction timeouts still apply independently. Readiness uses those real driver bounds, not a Promise race that leaves a query running.
- Inspection shutdown stops timers, disconnects the producer owned by the service, then closes Queue and Worker. In-flight work still relies on persisted status/reconciliation after interruption.

## Safe local regression commands

Run from the repository root after `npm --prefix apps/api run build`:

```sh
node apps/api/tests/integration/inspection-redis-lifecycle.integration.cjs
node apps/api/tests/integration/active-profile-read.integration.cjs
node apps/api/tests/integration/catalog-read.integration.cjs
node apps/api/tests/integration/database-deadlines.integration.cjs
node apps/api/tests/integration/inbox-read.integration.cjs
node apps/api/tests/integration/credit-overview.integration.cjs
node apps/web/scripts/test-product-catalog.cjs
node apps/web/scripts/test-marketplace-reads.cjs
node apps/web/scripts/test-credit-overview.cjs
```

The Redis test requires Docker and a pre-installed `redis:8-alpine` image (`--pull never`). It creates a uniquely named loopback-only container, pauses/stops/restarts only that container, then removes it. It validates Redis reconnect/enqueue/shutdown and shared OTP CAS scripts; job database claims are stubbed in this lifecycle test. It does not validate provider execution or durable recovery across complete host/disk loss.

PostgreSQL read-model scripts require local `initdb`/`pg_ctl`, initialize a fresh temporary UTF-8 cluster on a free loopback port, apply the repository's migrations, and remove only their own cluster afterward. Do not point load tests at production or run a migration deploy/reset as a side effect of verification.

Existing `test:redis`, `test:otp` and password-reset Redis integration scripts use a local `redis-server` binary. On a machine without that binary, report the missing prerequisite; the Docker lifecycle test is additional evidence, not a claim those full suites ran. Existing credit/marketplace database suites remain important for money/ownership/idempotency rules.

## Compatibility and deployment

Apply the migrations already required by the existing application before deploying code; this optimization introduced no database migration. The checked-in OpenAPI and shared types describe additive read routes. Older product/list, message/order and credit-plan arrays remain available. Follow `backend-read-optimization.md` for callers still using them and known large-history fallback limits.

Two existing local web components (`inbox-screen.tsx`, `credit-wallet.tsx`) were untracked before this task. Their loader changes are verified in the working tree but are not swept into backend commits. A deployment based solely on these new commits must explicitly include the existing application files and those small loader deltas; tests in this checkout exercise the complete local application.

Documentation written earlier in the untracked `apps/api/REDIS.md`/`OTP.md` may describe a smaller implementation. This document records the current verified integration without overwriting those user files or asserting every legacy paragraph was audited.
