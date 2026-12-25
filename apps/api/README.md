# New backend

This directory is reserved for a NestJS backend written in TypeScript and running on Node.js. The planned data stack is PostgreSQL with Prisma, Redis for caching, rate limiting, and background jobs, Cloudflare R2 for object storage, and Docker for containerized development and deployment. PostgreSQL remains the system of record; job queue tooling has not been selected. No API is implemented or deployed here yet.

Future search and AI options include PostgreSQL full-text search first, Elasticsearch if advanced search needs justify a separate index, and pgvector for semantic retrieval. PyTorch or TensorFlow would be considered only for a defined custom-model training use case. None of these options, nor an AI provider or inference stack, has been selected or implemented.


## Proxy, rate limiting and hashing configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TRUST_PROXY` | unset (no proxy trusted) | Number of reverse-proxy hops in front of the API (e.g. `1`) or an Express address list (`loopback`). `true` is rejected. Set it correctly in production, otherwise per-IP rate limits see the proxy's IP. |
| `AUTH_IDENTIFIER_RATE_LIMIT` | `10` | Max register/login attempts per email/phone per client per 15 minutes, in addition to the per-IP limit. |
| `PASSWORD_HASH_CONCURRENCY` | `2` | Max simultaneous scrypt derivations; extra requests queue. |

Rate-limit counters are in-memory per process by default. For multiple instances,
call `setAuthRateLimitStoreFactory` (see `src/middlewares/auth-rate-limit.middleware.ts`)
before creating the app to supply a shared store such as `rate-limit-redis`; that
package is intentionally not a dependency of this repo.

## Production environment

Set `NODE_ENV=production` for both applications. `.env.example` in `apps/api` and `apps/web` lists every setting; these are the ones a deployment depends on.

| Variable | App | Notes |
| --- | --- | --- |
| `DATABASE_URL` | API | PostgreSQL connection string. |
| `JWT_SECRET` | API | Long random secret. |
| `CLIENT_ORIGIN` | API | Exact HTTPS origin of the website, without a path. |
| `TRUST_PROXY` | API | Number of proxy hops actually in front of the API (usually `1`) or an address list. Too low and all visitors share the proxy's IP; too high and clients can choose the IP that is recorded. Check after deploying. |
| `REDIS_URL` | API, web | Shared sessions, rate limits and background jobs. |
| `BFF_SHARED_SECRET` | API, web | Same random value of at least 32 characters on both. Required in production; `ALLOW_SHARED_RATE_LIMIT=true` on the API starts without it, with all web visitors sharing one rate limit. |
| `WEB_CLIENT_IP_HEADER` | web | Header that your ingress overwrites with the client IP. Set it only if clients cannot reach the web server directly. |
| `WEB_ORIGIN`, `API_CLIENT_ORIGIN` | web | Public website origin; `API_CLIENT_ORIGIN` must equal the API's `CLIENT_ORIGIN`. |
| `API_INTERNAL_URL` | web | Address the web server uses to reach the API. |
| `HCAPTCHA_SITEKEY`, `HCAPTCHA_SECRET`, `NEXT_PUBLIC_HCAPTCHA_SITEKEY` | API, web | Replace the development test keys. |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | API | Photo storage. |
| `RESEND_API_KEY`, `RESEND_FROM` | API | Email OTP. |
| `KYC_KEYS`, `KYC_ACTIVE_KEY`, `KYC_HMAC_KEY` | API | Required for KYC. Keep them outside the database backup: without them encrypted KYC data cannot be read. |

## Database backup and restore

Requires `pg_dump` and `pg_restore` (PostgreSQL client tools, at least the server's major version). Run from `apps/api`. With a pooled provider, use the direct or session-mode connection.

```sh
# Backs up the schema named in DATABASE_URL (default "public") to a new file outside the repository.
node scripts/backup-db.cjs /secure/path/reown-2026-01-01.dump

# Restores into RESTORE_DATABASE_URL, which is separate from DATABASE_URL on purpose.
RESTORE_DATABASE_URL=postgresql://user:password@host:5432/empty_db node scripts/restore-db.cjs /secure/path/reown-2026-01-01.dump
```

- A target that already contains objects is refused. `--confirm-non-empty` drops and recreates the objects found in the backup, in one transaction; other objects are left alone. Take a backup of the target first.
- The backup holds personal data: store it encrypted, restrict access, and delete it when no longer needed. Product photos live in object storage and are not included.
- Test a restore into an empty database before relying on a backup, and before running a migration in production.
