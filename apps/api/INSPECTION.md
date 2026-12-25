# Product photo inspection (MVP)

AI produces observations only. It never publishes, rejects, certifies ownership/authenticity, or verifies that a product works. Admin decisions remain available when AI is unavailable.

## Setup

Apply `npm run prisma:deploy`, generate the client/build, and run API with Redis available. The migration preserves existing listings as `reviewStatus=not_required`. New submissions and any saved edits become `pending` and `hidden`. Previously published image URLs now require the listing to remain public; responses are no-store.

Set these server-only environment variables (restart API workers after changing them):

```
OPENROUTER_API_KEY=<your key>
OPENROUTER_VISION_MODEL=nvidia/nemotron-3.5-super-vl:free
INSPECTION_WORKER_ENABLED=true
# Explicit opt-in only if accepting provider retention/training:
OPENROUTER_DATA_COLLECTION=deny
```

The example model was present in the official zero-price image-input catalog during implementation. The adapter checks the current catalog before use; availability and provider policies can change. Only the explicitly configured `:free` model is used, with no paid/provider fallback. Provider data collection defaults to denied. Explicitly setting `OPENROUTER_DATA_COLLECTION=allow` permits endpoints that may retain or train on submitted data; use only after accepting their policies and informing sellers. `deny` and `allow` are the only accepted values. If no eligible endpoint exists, AI fails visibly and admin review continues. Do not loosen privacy settings silently to obtain a free endpoint. API keys must never go into NEXT_PUBLIC variables.

At least one API instance must keep the worker enabled. BullMQ uses its own ioredis connections to `REDIS_URL` (including credentials/TLS/database), under the application's `REDIS_KEY_PREFIX` plus `inspection`. Every minute it recovers pending database requests, retries transient failures (max three attempts), and cleans expired originals in batches. Redis loss keeps requests in PostgreSQL; it cannot publish a listing. Connection warnings are throttled. Original cleanup runs independently of Redis while the worker host is enabled.

R2 bucket must remain private, with no public/custom-domain access to original keys. Originals are stored at `<R2_KEY_PREFIX>/originals/<UUID>.bin` with private/no-store. No public DTO returns original storage keys or GPS. Expired originals cannot be read through admin APIs even before the next deletion sweep. Retain SQL evidence/decisions for audit; only original bytes are removed at 30 days. Monitor cleanup warnings, queued/failed inspection rows and oldest pending request. Disabling every worker also disables automatic cleanup: keep a worker enabled.

## Photo rules

1–6 originals; JPEG, PNG, WebP and single-image HEIC/HEIF. Limit 5 MiB and 40 megapixels per image. MIME/extension alone are not proof of format. EXIF `DateTimeOriginal` and finite, in-range GPS latitude/longitude are required for every submitted or retained image. Legacy images must be replaced when their listing is edited. Missing timezone stays unknown; upload timestamps, filesystem dates and client-provided GPS never substitute for original metadata. There is no photo-age gate or geographic matching requirement in this MVP.

Original bytes are parsed and hashed before conversion. HEIC decoding uses an isolated, time-bounded worker with bounded concurrency, then sharp produces the metadata-free WebP. Browser HEIC conversion is preview-only; IndexedDB drafts and multipart upload retain the original bytes. Deleting/editing images does not extend the 30-day original retention window.

`400 PRODUCT_PHOTO_INVALID` includes zero-based `imageIndex`, `code`, `fields`:

- `METADATA_REQUIRED`: missing/invalid capture date or coordinates.
- `METADATA_UNREADABLE`: metadata cannot be parsed.
- `ORIGINAL_REQUIRED`: a retained legacy image has no validated original evidence.
- `FILE_TOO_LARGE`, `IMAGE_DECODE_FAILED`.

Oversized multipart may return 413; a busy HEIC decoder returns 503. Failed submissions preserve local drafts and clean uploaded objects. A private evidence/expiry record is written before original upload, independently of the listing transaction, so interrupted/failed submissions remain discoverable by the retention sweeper. EXIF can be edited: passing this gate is not proof of source authenticity.

## Admin API

Use a normal Bearer session belonging to an existing `role=admin` account (e.g. Swagger). There is no public role promotion endpoint or admin UI in this change. Revoke privileges through the database; authorization reads the active user profile server-side.

- `GET /api/v1/admin/product-reviews?cursor=<last review UUID>`: up to 50 current pending reviews, oldest first.
- `GET /api/v1/admin/product-reviews/:id`: immutable snapshot, selected private metadata, and inspection history.
- `GET /api/v1/admin/product-reviews/:id/images/:imageId`: sanitized review image.
- `GET /api/v1/admin/product-reviews/:id/originals/:imageId`: private original before expiry.
- `POST /api/v1/admin/product-reviews/:id/decision`: `{revision:1, decision:"approve"|"reject", reason?:"..."}`. Rejection requires a nonblank reason. Returns 409 for a stale/already-decided revision. Decisions store the administrator and time. Approval publishes; rejection keeps the listing hidden.
- `POST /api/v1/admin/product-reviews/:id/inspections`: enqueue another report for the current pending review, preserving earlier attempts; returns 409 if already queued or no longer current.

AI reports contain `summary`, `productObservations`, `visibleDefects`, `imageQuality`, `inconsistencies`, `limitations`. Findings cite image UUIDs, visible evidence, and qualitative low/medium/high certainty. There is no approval field, aggregate product score, or calibrated probability. Reports are validated against a strict schema; invented image references or malformed results fail. Only metadata-free image bytes and selected listing text go to OpenRouter, never original EXIF/GPS or seller identity. Visible content may itself contain personal information: sellers are informed of third-party analysis before submission.

Revision locks prevent stale admin decisions; reports are attached to their own immutable revision and stale jobs are cancelled. Existing sold-listing immutability and create-request idempotency remain in force.

## Verification

`npm test` covers EXIF extraction, HEIC fixture, report/transport validation and existing API behavior. `npm run test:inspection` starts disposable PostgreSQL, applies all migrations and uses actual Redis with a unique prefix, fake R2/Resend, and an observation-only test provider. It verifies private originals, public image gating, real queue recovery, human-only publication, revisions/rejections and retention cleanup. It never sends test photos to a live AI provider. Live OpenRouter inference requires your configured key and eligible provider; model availability alone does not establish report quality.

## OpenRouter failures

The worker logs a safe error code, HTTP status, attempt and retry flag; it never logs provider response bodies, image bytes, listing descriptions or credentials. `AI_DATA_POLICY_BLOCKED` means OpenRouter returned 404 because no endpoint satisfies the account/request data policy (including the separate free-model training policy). Check https://openrouter.ai/settings/privacy and the chosen model's provider policies. Keep the current policy and choose an eligible endpoint, or explicitly decide whether sharing data for training is acceptable. The application never changes its data policy automatically. Account settings and `OPENROUTER_DATA_COLLECTION` must both allow the chosen endpoint.

Other actionable codes: `AI_AUTH_FAILED` (401), `AI_CREDITS_REQUIRED` (402), `AI_ACCESS_DENIED` (403), `AI_NO_ENDPOINTS` (404 without a policy message), `AI_INVALID_REQUEST` (400/422). These stop without automatic retries. `AI_PROVIDER_TIMEOUT` (408), `AI_RATE_LIMITED` (429) and server failures retry up to three attempts with backoff. Error envelopes arriving under HTTP 200 are also classified. `next_attempt_at` is used only while status is `queued`; a `failed` row does not run again automatically. After correcting configuration, enqueue a new attempt through the admin inspections endpoint above to preserve history.

For models advertising `structured_outputs`, the adapter sends strict `json_schema` derived from the report validator and requires endpoint parameter support. Models advertising only `response_format` receive JSON-object mode. Every response still undergoes local schema and image-reference validation; malformed reports never become review decisions.

## Seller listing management

- `GET /api/v1/products/mine/:id/inspection` returns the latest inspection for the current revision, only for the authenticated seller. Only validated completed reports and safe status fields are returned; private evidence metadata, hashes, storage keys and provider payloads are excluded. Newer pending attempts do not expose a previous revision's report.
- `DELETE /api/v1/products/:id` soft-deletes an owned, unsold listing without orders (204). Sold listings or any linked order return 409. A product row lock serializes deletion with edits, state changes and review decisions. Pending reviews are superseded and queued/processing inspections cancelled. Audit rows and original-retention evidence remain; public and owner image/detail endpoints stop serving the removed listing.

New submissions and manual re-inspections use prompt `v2`. Existing jobs keep their recorded version and use the immutable `v1` template. V2 actively checks category-relevant visible damage, references the image and affected part, distinguishes uncertain signs from clear observations, asks for missing angles through image-quality findings, and does not infer internal faults or certify functionality. No observed defect is not proof that a product has no fault. The seller can open these observations alongside their photos from listing management.

## Slow endpoints and network failures

Completion requests default to 90 seconds, configurable through `OPENROUTER_REQUEST_TIMEOUT_MS` (integer 1000–120000 ms). The catalog deadline remains 10 seconds. The worker remains asynchronous with at most three attempts, so this does not delay listing submission. A queued row with `error_code` describes the previous failure, not a final failure; `next_attempt_at` is UTC and the minute reconciliation loop may add scheduling delay.

Safe transport diagnostics distinguish `AI_REQUEST_TIMEOUT` (including a timeout reading the response body), `AI_DNS_ERROR`, `AI_CONNECT_TIMEOUT`, `AI_CONNECTION_RESET`, `AI_NETWORK_UNREACHABLE`, and other `AI_TRANSPORT_ERROR` failures. Logs include the catalog/completion stage without raw error messages or image data. Template reads fail separately as `AI_TEMPLATE_UNAVAILABLE`. A longer deadline does not repair DNS failures or an unreachable network.

## Development template packaging

Nest CLI assets watch whole `inspection/templates`, `inspection/workers`, and `otp/templates` directories. Expanded file globs capture only files present when the CLI starts and can miss a newly added prompt version. Development loads assets from `.dev-dist`; production loads from `dist`. Restart the Nest CLI after changing `nest-cli.json`. `node apps/web/scripts/test-auth-live.cjs --watch-build --inspection` verifies initial v1/v2 assets, dynamically added/changed/deleted templates, parallel production builds, incremental restarts, and inspection flows using disposable services.

Image-reference constraints are built per request: all four finding groups have `imageIds.items.enum` restricted to the uploaded image UUIDs, and the system instruction repeats that exact allowlist. Each request clones the base JSON Schema, so concurrent listings cannot change each other's allowed references. Local validation still rejects unknown UUIDs if a provider ignores schema constraints; the adapter never guesses an image or silently rewrites references.
