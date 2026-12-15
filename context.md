# Context: những gì đã làm ngày 2026-12-15

Tài liệu này ghi lại phiên làm việc rà soát PR, review code và sửa lỗi của repo ReOwn, để người sau (hoặc agent sau) nắm được bối cảnh mà không phải đọc lại lịch sử.

## Bối cảnh ban đầu

- `main` có CI đỏ (job `test`) từ trước, nên các PR Dependabot đã được merge khi CI đỏ.
- Nguyên nhân gốc: thư mục gốc còn là dự án Vite cũ, trong khi `apps/web` đã chuyển sang Next.js 16 và code cũ được dời vào `drafts/`.
- Không có branch protection trên `main`.

## Tổng quan repo hiện tại

| Thư mục | Nội dung |
| --- | --- |
| `apps/web` | Next.js 16, React 19, Tailwind 4. Hiện chỉ có trang chủ, layout, trang lỗi. |
| `apps/api` | NestJS 11, Prisma 7, PostgreSQL, Zod, OpenAPI sinh ra từ code. |
| `shared/` | Search, scoring, policy (JS thuần, có test vitest) và type API sinh ra (`shared/api`). |
| `.github/workflows` | `ci.yml` (shared + web) và `api.yml` (API, OpenAPI, Postgres). |
| `.agents`, `.github/skills`, `.github/agents`, `.github/hooks` | Công cụ agent do nhóm thêm, được giữ nguyên. |

Gốc repo chỉ còn `vitest` để chạy test của `shared/`. `apps/web` và `apps/api` có `package.json` và lockfile riêng.

## Quy trình đã dùng

1. Lấy danh sách branch/PR (cài `gh` bằng winget, đăng nhập qua trình duyệt).
2. Review mã nguồn bằng 3 subagent Sonnet đọc song song: `apps/api`, `apps/web`, gốc/shared/CI.
3. Lập kế hoạch fix, chia thành các PR nhỏ.
4. Giao 4 subagent Sonnet làm song song trong worktree riêng, mỗi agent chỉ commit cục bộ. Sau đó đọc lại diff, đẩy lên và mở PR.
5. Chờ CI xanh rồi mới merge từng PR bằng merge commit.

## Các PR đã merge

| PR | Nội dung |
| --- | --- |
| #2 | `actions/checkout` v5 → v7 |
| #25, #26 | Dependabot: nhóm web, nhóm shared |
| #27 | **Sửa CI đỏ**: chuyển `mock.js` vào `shared/fixtures`, thêm `vitest.config.js`, xóa `vite.config.js`, `vercel.json`, `e2e/` và `playwright.config.js` ở gốc. CI build và chạy e2e từ `apps/web`. Trang chủ có `<h1>`, skip link, `lang="vi"`. |
| #28 | Luật Dependabot (bỏ qua major của typescript/eslint/@types/node, gộp nhóm nestjs và zod), `.env.example`, README theo stack hiện tại |
| #29 | Web: security headers (CSP, nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options), `error.tsx`, `global-error.tsx`, `not-found.tsx`, `engines` Node >= 22 |
| #30 | API: `TRUST_PROXY`, rate limit theo định danh (email/phone), giới hạn scrypt đồng thời |
| #31 | API: index cho FK, `Session.ipAddress` thành `String?`, cửa sổ ân hạn refresh token, dọn session hết hạn, `GET /health/ready` |
| #32, #33, #36, #37 | Dependabot: shared, Playwright 1.66, Zod 4 cùng zod-to-openapi 9, nhóm API |
| #38 | Rút `package.json` gốc xuống còn `vitest` (lockfile 5.276 → 1.189 dòng) |
| #39 | Pin action theo SHA (v7), `push` chỉ chạy trên `main` |
| #40 | Dependabot giữ lại bản major của `@nestjs/*` |

Đã đóng: #3, #4 (thay bằng #39), #14, #16, #34 (gói gốc đã bị gỡ), #35 (xem bên dưới). Dependabot tự đóng #8–#12, #9, #15, #23, #24.

## Biến môi trường mới (API)

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `TRUST_PROXY` | tắt | Số hop proxy tin cậy hoặc danh sách địa chỉ. `true` bị từ chối. **Production phải đặt đúng.** |
| `AUTH_IDENTIFIER_RATE_LIMIT` | 10 | Số lần thử mỗi 15 phút cho mỗi email/phone |
| `PASSWORD_HASH_CONCURRENCY` | 2 | Số phép scrypt chạy đồng thời |
| `REFRESH_TOKEN_REUSE_GRACE_SECONDS` | 10 | Cửa sổ ân hạn khi dùng lại refresh token; `0` để tắt |
| `SESSION_CLEANUP_INTERVAL_SECONDS` | 3600 | Chu kỳ dọn session; `0` để tắt |
| `SESSION_CLEANUP_RETENTION_SECONDS` | 604800 | Giữ session đã hết hạn/thu hồi bao lâu trước khi xóa |

## Điều cần lưu ý

- **Rate limit store mặc định là in-memory**, không dùng chung giữa nhiều instance. Có hook `setAuthRateLimitStoreFactory` để cắm Redis, nhưng chưa thêm dependency.
- **Giới hạn theo định danh** cho phép kẻ tấn công khóa tạm thời đăng nhập của một tài khoản (bucket theo email/phone).
- **Cửa sổ ân hạn refresh token**: token bị đánh cắp rồi replay trong 10 giây đầu vẫn nhận được token mới. Test tích hợp DB đặt grace bằng `0` để kiểm tra việc thu hồi nghiêm ngặt; phần ân hạn được test bằng unit test.
- **Migration `20261215000000_fk_indexes_session_ip_text`** xóa giá trị cũ của `sessions.ip_address` (không có code nào đọc hay ghi cột này). Đã chạy được trên Postgres của CI.
- **CSP** dùng `'unsafe-inline'` cho script và style để trang còn tĩnh; nên siết bằng nonce khi có trang động.
- **Chưa nâng được NestJS 12**: `@nestjs/schematics` 12 đòi TypeScript 6, nhưng `openapi-typescript` 7.13 chỉ hỗ trợ TypeScript 5 (lỗi ERESOLVE ở `npm ci`). Dependabot đang bỏ qua major của `@nestjs/*` và `typescript` cho đến khi `openapi-typescript` hỗ trợ TS 6.
- Token `gh` chưa có scope `workflow`: không merge được PR sửa file workflow qua `gh` (đẩy bằng `git push` vẫn được).

## Chưa làm / việc còn lại

- Đặt `TRUST_PROXY` cho môi trường production.
- Bật branch protection yêu cầu check xanh trên `main`.
- Store rate limit dùng chung (Redis hoặc Postgres) khi chạy nhiều instance.
- Helmet và tắt `/docs` ngoài môi trường dev cho API; `.env.example` còn thiếu các biến mới ở trên.
- Một số mục P2/P3 trong review chưa xử lý: tên khóa JWT và xoay khóa, thiếu `createdAt/updatedAt` ở nhiều model Prisma, kiểu tiền `Int` chưa ghi chú đơn vị, pipe Zod chưa áp toàn cục, API client cho web (`openapi-fetch`) chưa có, `proxy.ts` cho web chưa có.
- Nâng NestJS 12 cùng TypeScript 6 khi hệ sinh thái sẵn sàng.

## Dọn dẹp cuối phiên

Đã xóa `drafts/` (code Express và web cũ, 135 file) và `docs/` (tài liệu mô tả bản triển khai cũ) khỏi `main`. Vẫn xem được trong lịch sử git trước commit dọn dẹp này. README gốc và `apps/api/README.md` đã bỏ các liên kết tới hai thư mục này.
