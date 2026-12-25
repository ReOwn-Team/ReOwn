# Backend optimization progress

Target: MVP, one API/worker machine, PostgreSQL system of record, existing Redis. Backward-compatible read APIs; no frontend visual changes. Branch `feat/mvp-version`.

## Completed

- Domain wiring: standalone MarketplaceModule, shared StorageModule (one storage provider), credit request schemas and response views separate from route handlers. Existing HTTP contract unchanged in this refactor; 635 Jest tests and build passed.
- New `GET /api/v1/products/catalog` and authenticated `/products/mine/catalog`: `{ items, nextCursor }`, default 24/max 50, title search/category/maxPrice, new/ascending-price/descending-price sort. Cursor includes filter/sort/owner scope and ID tie-breaker. Invalid/changed-filter cursors return 400. This is seek pagination, not a stable historical snapshot under concurrent price edits.
- Summary queries select card fields and first image ID/count only; no descriptions, defects, review history, object keys or whole galleries. Owner image URLs remain authenticated. Public legacy list/detail no longer query unused review reasons; their response shape is preserved.
- BFF exposes both new routes, preserves only known query names, rejects duplicates/unknowns; a separate typed `listProductSummaries` client returns summaries without pretending they are full details.
- Redis URL/prefix validation is shared by the API and inspection queue. BullMQ uses a separate producer with offline queuing disabled, a 2s command deadline and bounded per-request retries; the blocking worker retains its required connection policy. Reconciliation resumes on reconnect and keeps PostgreSQL as the job source of truth. Shutdown disconnects the owned producer before closing Queue/Worker.
- Redis lifecycle verified against an isolated, pre-installed `redis:8-alpine` Docker container: unresponsive enqueue returns, queued test work is retained, stop/start recovers the API connection and reconciliation, shutdown during an outage returns. This lifecycle test stubs database claims; it does not prove exactly-once execution. Reproduce: `node apps/api/tests/integration/inspection-redis-lifecycle.integration.cjs`. Full API regression: 670 tests passed.

## Catalog measurements

Disposable PostgreSQL seeded with 125 products, 6 images/product, 10KB description and 2KB defects, 121 public listings; 20 sequential warm reads. No production requests or remote database used.

| Read | SQL queries/request | JSON bytes | Local p50 | Local p95 |
|---|---:|---:|---:|---:|
| Legacy public array (100 items), after removal of review query | 4 | 1,338,100 | 12.36ms | 15.57ms |
| New summary page (24 items) | 4 | 10,725 | 4.11ms | 6.41ms |

These payloads have different page sizes; this is not a same-work throughput claim. Query count stays constant across pages rather than growing per product. Before removing the unused review relation the legacy query count was 5. No new DB indexes were added from this small dataset: it does not establish a production bottleneck.

Reproduce: build API, then `node apps/api/tests/integration/catalog-read.integration.cjs` (requires local PostgreSQL binaries; creates/stops its own temporary cluster). BFF/client checks: `node apps/web/scripts/test-product-catalog.cjs` (no server/upstream required).

## Deliberate compatibility boundary

The current global web catalog supplies complete product/detail-shaped data to several legacy consumers. It still uses the old list endpoint. Switching it to one summary page would silently truncate discovery and erase detail fields. This work does not loop over every page or insert fabricated empty detail fields. The new summary API/client is ready for consumers that can own pagination; full Home/Browse conversion requires separate loader/pagination work, not a cosmetic redesign. Existing endpoints remain until callers are migrated explicitly.

## Authorization, readiness and OTP

- Protected requests now read safe user fields and the active session-family predicate in one SQL query. PostgreSQL integration verifies immediate role changes, wrong-family rejection, expiry, revocation and locked accounts; no authorization cache was introduced.
- PostgreSQL driver limits: connection checkout 2s, statement execution 5s. Disposable-DB tests verify server-side query cancellation, pool exhaustion and recovery; no abandoned Promise-only query timeout.
- `GET /api/v1/health/ready` reports sanitized PostgreSQL/Redis availability and returns 503 if either is down or Redis is unconfigured. `/api/v1/health` remains process liveness. This is not a probe of email/R2/AI provider availability.
- Login/reset stores share only version-checked activate/discard scripts. Existing reserve/consume and quota policies remain separate. Real Redis tests verify stale callbacks cannot overwrite/discard the new record and activation preserves TTL.

## Inbox and bounded history

- `GET /marketplace/inbox?limit=24&before=<id>` returns participant-filtered conversations plus only public product name/first-image URL, or null for unavailable/private listings. First page is one SQL query; subsequent cursor ownership check is a second fixed query, not one per item.
- Added `/marketplace/conversations/:id/messages/page` and `/marketplace/orders/page`, preserving the old array endpoints. Pages return `{ items, nextBefore }` with max 100 and timestamp/ID tie-breakers. Order summaries expose only title from the product snapshot, not the full snapshot or shipping/contact fields.
- Disposable PostgreSQL test traverses 105 tied conversations/messages, checks cursor ownership and private product redaction. Browser test displays 12 conversations using one inbox request and zero product-detail requests. Full chat/inbox suite: 16 passed on desktop/mobile.
- The existing inbox UI retains its documented 100-most-recent scope. The backend can page older results; this task does not add a new pagination UI.

## Credit read models

- Added `/credit/overview`, `/credit/plans/page` and `/credit/sales/page`. Overview reads wallet + a bounded plan page in Repeatable Read. Projections select only response fields; plan rows read the product title with one batched JSON projection rather than full stored descriptions. Sales summaries omit recipient name/phone/address.
- Stable acceptedAt/ID and confirmedAt/ID pagination (null confirmation times last), ownership-restricted cursors, default 24/max 100. Existing array endpoints keep their behavior. Purchase/replay/lookup share explicit response projections; wallet serialization is reused without changing financial locks/idempotency/version checks.
- Disposable PostgreSQL tests exercise 105 real credit purchases, tied plan/sale/order pages, null confirmation times, cross-user rejection and PII omission. Existing isolated credit purchase/repayment/concurrency suite passes.
- New loader uses one overview request for up to 100 plans; an old server returning 404 falls back to the two legacy reads. More than 100 plans explicitly falls back to the full legacy plan endpoint rather than silently hiding debt or looping every page. This is a compatibility limit, not a claim that large-history overfetching is solved. Browser overview/repayment checks: 4 passed; user refresh issues one overview read in the normal case (dev Strict Mode can replay the mount effect).

## Local caller ownership

`features/chat/inbox-screen.tsx` and `features/account/components/credit-wallet.tsx` were already untracked user files. Their data-loading-only edits are applied locally and verified, but their pre-existing implementations are not swept into backend commits. Keep these local files with the deployment; the tracked clients/BFF/contracts are committed independently. No styling was changed.

## Remaining limits

Global Home/Browse catalog and owner management callers still use legacy full-list contracts; the all-plan compatibility fallback is unbounded. Explicit pagination UI/data ownership is needed before removing those endpoints. Indexes and production-scale load capacity were not changed or claimed. No business-read cache, WebSocket migration, new search engine or ORM migration was added. Final validation uses disposable local stores, not production data.

## Final verification (2026-12-25)

- API build and OpenAPI/shared generated-type checks passed; 44 Jest suites / 689 tests passed.
- Five new PostgreSQL integration scripts passed (catalog, active-profile, database deadlines, inbox, credit overview), plus the existing marketplace-local regression. The existing credit-local concurrency/idempotency regression also passed.
- Docker Redis lifecycle/CAS integration passed, including pause/unpause and stop/start; original `redis-server`-based suites were not rerun because that binary is absent.
- Three isolated web BFF/client self-checks passed. Changed-file ESLint and web app/E2E typecheck passed; unit tests remain outside this typecheck because the existing `vitest` dependency is missing.
- Source-server browser regressions passed: 16 chat/inbox + 4 credit overview/repayment cases across desktop/mobile. Initial attempts reused stale bundles or hit a Turbopack panic; successful reruns used a separate webpack dev server, not a modified production server.
- No production load test, remote migration, external-provider delivery test or whole-web release sign-off was performed. Catalog latency measurements are local warm-read observations, not a deployment SLO.
