# ReOwn

**A secondhand marketplace experience designed for students.** ReOwn brings product discovery, budget-aware recommendations, and buyer and seller trust signals into one responsive web app.

> [!IMPORTANT]
> ReOwn is under active development and is **not a production financial service**. Payments, lending, and identity checks are not processed. Treat scoring and installment flows as product demonstrations.

## What you can explore

- Browse and search secondhand listings, then filter by category, price, condition, and seller trust.
- Adjust income, savings, and interests to explore budget-based recommendations.
- Walk through simulated buying, selling, messaging, notifications, and order flows.
- Inspect buyer and seller scoring explanations and example installment schedules.
- Use the responsive interface in light or dark mode.

These flows demonstrate product behavior, **not** a production financial service.

## Technology

| Layer | Technology |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript (`apps/web`) |
| API | NestJS, TypeScript, Node.js (`apps/api`) |
| Database / ORM | PostgreSQL, Prisma |
| API contract | OpenAPI generated from the API (`apps/api/openapi.json`), typed client in `shared/api` |
| Shared logic | Search, scoring, and policy modules with unit tests (`shared/`) |
| Source control and CI | GitHub, GitHub Actions |

Redis, Cloudflare R2, Docker, and any search or AI tooling (Elasticsearch, pgvector, PyTorch/TensorFlow) are **not implemented**; they remain evaluation candidates. PostgreSQL stays the system of record. Current scoring and recommendations are rule-based, not AI-powered.

## Run locally

**Requirements:** Node.js 22, npm, and PostgreSQL for the API.

API (`apps/api`):

```bash
cd apps/api
cp .env.example .env      # fill in DATABASE_URL and JWT_SECRET
npm ci
npm run prisma:generate
npm run prisma:deploy
npm run dev
```

Web (`apps/web`, served on http://localhost:3001):

```bash
cd apps/web
cp .env.example .env
npm ci
npm run dev
```

## Development

| Location | Command | Description |
| --- | --- | --- |
| root | `npm test` | Run unit tests for `shared/`. |
| `apps/web` | `npm run lint` / `npm run typecheck` | Lint and type-check the web app. |
| `apps/web` | `npm run build` | Production build. |
| `apps/web` | `npm run e2e` | Playwright tests (`npx playwright install chromium` first). |
| `apps/api` | `npm test` | Jest unit tests. |
| `apps/api` | `npm run openapi:check` | Verify the generated OpenAPI spec and types are current. |
| `apps/api` | `npm run test:db` | Database integration tests (needs PostgreSQL). |

GitHub Actions ([.github/workflows/](.github/workflows/)) runs web checks and API checks on pushes and pull requests.

## Repository layout

```text
apps/
  web/               Next.js 16 frontend
  api/               NestJS + Prisma backend
shared/              Search, scoring, policy logic, and generated API types (with tests)
drafts/              Archived legacy code (api-v1, web-v1); not maintained or deployed
docs/                Product documentation
.github/workflows/   Automated checks
```

Code under [drafts/](drafts/) is kept for reference only. Some [documentation](docs/) may describe those earlier implementations.
