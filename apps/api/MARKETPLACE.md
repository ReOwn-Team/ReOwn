# Marketplace API

> Checkout persists real listing, order and installment records, but credit, repayment and seller payout are **simulated**. No external money transfer or carrier integration occurs. Apply migrations only after review; the test command below uses a disposable local PostgreSQL cluster and does not read the environment database URL.

All paths below start with `/api/v1`. Send `Authorization: Bearer <access token>`. Session and active-account checks use the existing access-token guard. Private responses are `Cache-Control: no-store`. IDs are UUIDs; amounts are integer VND. Unknown request fields are rejected. See `openapi.json` and `shared/api/schema.d.ts` for request and response schemas.

## Chat

- `POST /marketplace/conversations` — `{ "productId": "UUID" }`. Buyer opens or retrieves their unique conversation with that listing's seller. The listing must be publicly available; a seller cannot open a conversation with themselves. No reservation is made.
- `GET /marketplace/conversations` — up to 100 conversations involving the account, newest first.
- `GET /marketplace/conversations/{id}/messages` — up to 100 messages, newest first, for participants only.
- `POST /marketplace/conversations/{id}/messages` — `{ "id": "UUID", "body": "..." }`. The client-generated ID makes an identical retry safe; reuse with different content is 409. Body is trimmed and limited to 1–2,000 characters. Each sender may create at most 20 messages per rolling minute across conversations; 429 carries `Retry-After: 60`. Phone-like digit sequences, email/URLs and common contact, social and bank terms are rejected with 400 after Unicode normalization, decimal-digit normalization and removal of Unicode format characters. For numeric-only fragments, up to five immediately preceding messages from the same sender in the same conversation within two minutes are also screened. Recognized valid dates and explicitly labeled formatted currency amounts are exempted from the numeric check to reduce false positives. **This screening is heuristic**: spelled-out numbers, deliberate date/currency disguises, text mixed into fragments, longer delays and other obfuscation can evade it; ordinary content may still be blocked. It is not a complete DLP or moderation solution.

Conversation and message access by a nonparticipant returns 404. Historical conversations remain readable after the product is sold or hidden. Conversation and message lists are capped at 100 and do not yet support pagination.

## Fix giá (offers)

- `POST /marketplace/offers` — `{ "id": "UUID", "productId": "UUID", "amount": 750000 }`. Buyer submits a fixed VND amount against the current listing version. `id` is a client-generated idempotency key: an identical retry returns the same offer without consuming quota, even when a limit is reached; reuse with different content returns 409. A buyer may create at most 10 offers per rolling minute (429 with `Retry-After: 60`) and have at most 20 pending offers on currently available unchanged listings (409). Rejected, accepted, stale, sold or unavailable listings do not count as pending. The buyer currently cannot withdraw an offer, so an unchanged pending offer remains counted until the seller decides or the listing changes. Offer creation does not reserve stock.
- `GET /marketplace/offers` — returns an array of up to 100 offers where the account is buyer or seller. Optional query parameters: `limit` (1–100, default 100), `role` (`buyer` or `seller`), `status` (`pending`, `accepted`, `rejected`), `productId` (UUID) and `before` (the last offer ID from the previous page, exclusive). Keep filters unchanged between pages; a cursor not owned by the caller returns 404. Ordering is newest first by creation time and ID.
- `GET /marketplace/offers/{id}` — returns the stored offer to its buyer or seller, even if it is stale or the product has sold; unauthenticated requests receive 401 and missing or nonparticipant offers receive 404. Checkout independently rechecks eligibility.
- `POST /marketplace/offers/{id}/decision` — `{ "decision": "accepted" }` or `{ "decision": "rejected" }`; seller only. Repeating the same decision is safe, changing a decision is 409. Accepting is not a sale or reservation. Listing edits, sale, deletion, or unavailability make the offer unusable at checkout even if its stored status still says `accepted`.

## Checkout

`POST /credit/purchases` takes the existing credit purchase body with an optional `offerId`. `expectedPrice` is the **listing** price, not the offer price; `expectedPurchaseVersion` is the displayed product version. Both are checked against the locked listing. When `offerId` is present, the server selects the accepted offer price and checks its buyer, seller, product and listing version inside the purchase transaction. A missing, rejected, stale or another buyer's offer returns 409. Without `offerId`, the listing price is used. Only `fulfillment: "shipping"` with `address` is accepted for new purchases. New listings must also use shipping and cannot include meetup; old records are retained.

Buyer-scoped `idempotencyKey` must be reused with the identical body on retry. `GET /credit/purchases/by-key/{idempotencyKey}` retrieves a committed purchase; 404 is inconclusive while a request may still be in flight. Only one purchase can win a listing. Wallet updates, sold status, order, simulated payout/payment, installment plan and offer association commit atomically. Payment/payout statuses denote simulation, not a bank transfer.

Example body:

```json
{
    "productId": "7a2bc50e-2153-44e5-bf6f-268d041c296f",
    "expectedPrice": 1000000,
    "expectedPurchaseVersion": 0,
    "offerId": "dc162f72-cafc-41df-85b5-595b9e02c9d5",
    "idempotencyKey": "c3a7f1e8-3a13-4410-8db5-22a7ec410a49",
    "installments": 3,
    "fulfillment": "shipping",
    "recipientName": "Buyer",
    "recipientPhone": "0123456789",
    "address": "Delivery address"
}
```

## Orders and shipping

- `GET /marketplace/orders` — up to 100 persisted credit orders as buyer or seller; `simulated: true`.
- `GET /marketplace/orders/{id}` — participant-only order snapshot, recipient details, optional offer and shipment. Other accounts receive 404. Legacy meetup details remain readable.
- `POST /marketplace/orders/{id}/shipment` — seller only, `{ "carrier": "Carrier", "trackingNumber": "ABC123" }`. Records `shipped`; identical retry is safe, changing carrier/tracking after recording is 409. No carrier is contacted.
- `POST /marketplace/orders/{id}/delivery` — buyer only; no body. Confirms `delivered` after shipment; retry retains the original delivery time. There is no automatic delivery confirmation, tracking sync, cancellation, dispute or return workflow.

## Database and tests

`prisma/migrations/20261203000000_marketplace_mvp/migration.sql` adds offers, conversations, messages and shipments plus the order-offer link. The marketplace tables have RLS enabled without direct-client policies. `20261204000000_marketplace_abuse_financial_rls` additionally enables RLS and a restrictive deny-all policy on `orders`, `payments`, `installment_plans`, `installments`, `credit_wallets`, `credit_purchases`, `credit_repayments` and `simulated_seller_payouts`, even if permissive policies exist. The trusted backend database role must own those tables or have `BYPASSRLS`; a normal role will not see or modify the rows and the application will stop working unless provisioned correctly. Table owners and BYPASSRLS/superuser roles bypass these policies; restrict and protect their credentials. RLS is not forced for table owners. Existing records are not rewritten. Review existing direct-client integrations and policies before applying this migration; protect other sensitive tables separately.

Run `npm run test:marketplace` and `npm run test:credit` from `apps/api`. Both create an isolated local PostgreSQL cluster with `initdb` and `pg_ctl`, apply SQL migrations there, and destroy it afterwards. They require PostgreSQL executables on `PATH` and a non-root OS user. Marketplace HTTP tests use the actual guard with test token/session providers; they do not validate production JWT issuance or external services.
