# ReOwn API

NestJS/TypeScript API with Prisma/PostgreSQL as the system of record. Implemented domains include authentication/OTP/password reset, profiles/avatars, product listings/reviews, KYC, marketplace conversations/offers/orders, admin and persisted credit/repayment records. Financial settlement is simulated; there is no claim of real payment processing.

Redis supports shared authentication limits, OTP/reset challenges and BullMQ product-inspection jobs. The web BFF maintains its own Redis-backed server sessions. Business-read caching is not enabled: queries and response projections are optimized before introducing cache invalidation complexity. R2 stores images; provider configuration and real delivery are separate deployment concerns.

## Structure and contracts

- `modules/`: user, products, KYC and admin wiring. `marketplace/` and `credit/` own their domain modules/services/controllers.
- `storage/`: shared storage provider; `redis/`: validated connection/namespace configuration. Drivers retain separate blocking-worker and request-client policies.
- `dtos/`: input validation and bounded pagination. `models/`, feature read models and response views: explicit safe projections, not unrestricted database records.
- `openapi/`: generated HTTP contracts; `tests/unit`, `tests/http`, `tests/contract`, `tests/integration`: layered regression checks.

HTTP routes are under `/api/v1`. Existing array endpoints remain compatible. New catalog summaries, inbox pages and credit overview/page endpoints are documented in [backend read optimization](../../docs/backend-read-optimization.md). Redis failure policy, readiness and commands are in [backend operations](../../docs/backend-operations.md).

## Local verification

From the repository root:

```sh
npm --prefix apps/api test -- --silent
npm --prefix apps/api run build
npm --prefix apps/api run openapi:check
node apps/api/tests/integration/catalog-read.integration.cjs
node apps/api/tests/integration/active-profile-read.integration.cjs
node apps/api/tests/integration/database-deadlines.integration.cjs
node apps/api/tests/integration/inbox-read.integration.cjs
node apps/api/tests/integration/credit-overview.integration.cjs
```

The read-model integration scripts create their own temporary PostgreSQL cluster and never use a configured remote database. The Redis lifecycle test uses an existing local Docker `redis:8-alpine` image without pulling it. See operations documentation before running integrations. The old Express implementation in `drafts/api-v1/` is reference material, not the active API.

## Credit wallet and mock settlement

Credit wallets, limits, orders and installment plans are persisted MVP records associated with real users and products. A credit purchase marks the real listing sold and records the seller as paid. **Financial settlement is mocked:** no real money is transferred to the seller or collected from the buyer. A successful simulated installment payment updates the recorded installment and available credit but does not charge a payment method. The existing `simulated` fields and simulated provider/payout records indicate mock settlement, not that the marketplace records are disposable or isolated.

Credit grants and purchases do not require an enablement flag. The application requires the credit migrations to be applied in the deployment environment, and continues to enforce authentication, ownership, admin limit checks, idempotency, and transactional listing and wallet updates.

Product responses expose `purchaseVersion`, an integer checkout version independent of review `revision`. When buying, send the displayed `price` as `expectedPrice` and `purchaseVersion` as `expectedPurchaseVersion` in `POST /api/v1/credit/purchases`. The server compares both under the product lock. A 409 indicates a changed/unavailable listing or an idempotency conflict; refresh the listing and confirm its current terms before making a new purchase. Failed attempts do not reserve an idempotency key. Successful retries must include the original price and version and return current order/plan state. Keys from purchases made before versioned checkout cannot be validated against a version and return 409 on retry; existing plans remain readable and payable.

For limit changes, first read `GET /api/v1/admin/credit/users/:id/limit`, then send `PUT` with both `creditLimit` and `expectedCreditLimit` (the observed limit, or 0 for a user without a wallet). A mismatch returns 409 without changing the wallet or writing an audit entry. After a lost response, read the wallet again before deciding what to do; a value comparison cannot detect an intervening change that returns to the same value (ABA).

To reconcile a purchase, an authenticated buyer who still has its key can call `GET /api/v1/credit/purchases/by-key/:idempotencyKey`. It returns the committed order and current plan state, or 404 if no committed purchase is visible for that buyer. **A 404 is not proof of failure:** the original request may still be in flight and can commit later. Do not treat it as permission to create a new purchase with a different key. This lookup requires the original key; if logout has already erased it, use the buyer's plan history to investigate or arrange for the client to retain the key safely until reconciliation. This API does not recover a lost key.

The product version is advanced by database triggers for product and photo mutations. Deploy the purchase-version migration before deploying code that reads it; photo writes must not disable these triggers. Run `npm run test:credit` to exercise the feature against a disposable local PostgreSQL cluster; it does not use the configured remote database.

## Web Push

Apply migrations with `npm run prisma:deploy`. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (a `mailto:` contact or HTTPS URL) in the API environment. Generate a persistent key pair with `npx web-push generate-vapid-keys`; keep the private key in a secret manager. The public key must be made available to clients through deployment configuration. Missing or invalid configuration disables delivery without affecting reviews.

Authenticated clients can POST a standard `{ endpoint, keys: { p256dh, auth } }` subscription to `/api/v1/push/subscriptions` and DELETE with `{ endpoint }`. The limit is 10 subscriptions per user. Only exact HTTPS hosts `fcm.googleapis.com`, `updates.push.services.mozilla.com`, and `web.push.apple.com` are accepted. Other provider hosts, including regional Apple hosts, are not supported unless explicitly allowlisted. Push endpoints and keys are sensitive; protect database access and avoid logging request bodies.

After a successful product-review decision or edit, a generic notification is sent on a best-effort, in-process basis. It can be lost on shutdown or restart; there is no durable queue or retry. Expired subscriptions (HTTP 404/410) are removed. No notification is sent if the review transaction fails.
