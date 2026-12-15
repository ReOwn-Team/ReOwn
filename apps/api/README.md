# New backend

This directory is reserved for a NestJS backend written in TypeScript and running on Node.js. The planned data stack is PostgreSQL with Prisma, Redis for caching, rate limiting, and background jobs, Cloudflare R2 for object storage, and Docker for containerized development and deployment. PostgreSQL remains the system of record; job queue tooling has not been selected. No API is implemented or deployed here yet.

Future search and AI options include PostgreSQL full-text search first, Elasticsearch if advanced search needs justify a separate index, and pgvector for semantic retrieval. PyTorch or TensorFlow would be considered only for a defined custom-model training use case. None of these options, nor an AI provider or inference stack, has been selected or implemented.

The previous Express/PostgreSQL implementation is archived in [drafts/api-v1/](../../drafts/api-v1/) for reference. Review its security, data model, and deployment assumptions before reusing any code or configuration.

## Proxy, rate limiting and hashing configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TRUST_PROXY` | unset (no proxy trusted) | Number of reverse-proxy hops in front of the API (e.g. `1`) or an Express address list (`loopback`). `true` is rejected. Set it correctly in production, otherwise per-IP rate limits see the proxy's IP. |
| `AUTH_IDENTIFIER_RATE_LIMIT` | `10` | Max register/login attempts per email/phone per 15 minutes, in addition to the per-IP limit. |
| `PASSWORD_HASH_CONCURRENCY` | `2` | Max simultaneous scrypt derivations; extra requests queue. |

Rate-limit counters are in-memory per process by default. For multiple instances,
call `setAuthRateLimitStoreFactory` (see `src/middlewares/auth-rate-limit.middleware.ts`)
before creating the app to supply a shared store such as `rate-limit-redis`; that
package is intentionally not a dependency of this repo.
