# Context: dọn giao diện cho bản public release (2026-12-16)

Nhánh `chore/public-copy`, chỉ đụng `apps/web`. Mục tiêu: bỏ text dành cho dev/demo, ghi chú và hướng dẫn thừa, dấu gạch ngang dài trong text hiển thị, để giao diện đọc như bản chính thức. Không đổi logic hay tên export.

## Nguyên tắc đã dùng

- Bỏ: "Dữ liệu minh họa", "mô phỏng", "(mẫu)", "demo", nút "Đặt lại demo", nhắc đến API trong thông báo cho người dùng.
- Thay `—` và `–` trong text hiển thị bằng dấu phẩy, "đến" hoặc `-`.
- Giữ cảnh báo trạng thái thật (thanh toán và chia kỳ chưa kích hoạt, tính năng chưa khả dụng).

## Bảng thay đổi

| Khu vực | File | Thay đổi |
| --- | --- | --- |
| Layout | `components/layout/site-shell.tsx` | Bỏ thanh "Dữ liệu minh họa · lưu trên thiết bị" và nút "Đặt lại demo" cùng hộp thoại xác nhận ở Footer; aria-label logo "ReOwn, trang chủ" |
| Layout | `components/ui/demo-note.tsx` | Text mặc định thành "Thanh toán chưa được kích hoạt." |
| App | `app/error.tsx`, `app/layout.tsx`, `app/manifest.ts`, `app/help/page.tsx`, `app/team/page.tsx` | Rút gọn metadata và mô tả, bỏ ghi chú thừa |
| App | `public/offline.html` | Tiêu đề "Không có kết nối \| ReOwn" |
| Tài khoản | `features/account/components/installments-tab.tsx` | Bỏ "· Minh họa", gỡ import `Info` thừa |
| Tài khoản | `.../security-tab.tsx` | "Tính năng đổi mật khẩu chưa khả dụng." (bỏ nhắc API) |
| Tài khoản | `.../verification-dialog.tsx` | "10 đến 20 giây" |
| Đăng nhập | `features/auth/auth-overlay.tsx` | "Tính năng khôi phục mật khẩu chưa khả dụng." |
| Admin | `features/admin/kyc-review-screen.tsx` | `start-end` thay en dash |
| Admin | `features/admin/products/product-review-screen.tsx` | Dọn ghi chú thừa |
| Lib | `lib/kyc/client.ts` | "16 đến 45" |
| Duyệt sản phẩm | `features/browse/browse-screen.tsx` | Bỏ "Dữ liệu minh họa." |
| Sản phẩm | `features/products/product-screen.tsx` | Bỏ "Thanh toán là mô phỏng." |
| Sản phẩm | `.../product-gallery.tsx` | ", ảnh N" thay "— ảnh N"; "Ảnh sản phẩm" |
| Sản phẩm | `.../product-seller.tsx` | Bỏ dòng "Đánh giá và số tin là dữ liệu minh họa." |
| Đã lưu | `features/saved/saved-screen.tsx` | Bỏ "· được lưu trên thiết bị này" |
| Người bán | `features/sellers/seller-profile-screen.tsx` | Bỏ "Dữ liệu mẫu", "Đánh giá mẫu", "(mẫu)", "Người mua demo" thành "Người mua" |
| Mua hàng | `features/purchase/checkout-screen.tsx`, `order-detail-screen.tsx`, `components/order-summary.tsx`, `components/payment-plan.tsx` | Bỏ ghi chú mô phỏng |
| Mua hàng | `.../review-dialog.tsx` | Toast "Đã gửi đánh giá." |
| Bán hàng | `features/selling/sales-screen.tsx`, `sell-screen.tsx` | Dọn ghi chú thừa |
| Mock | `mocks/store.tsx` | Rút thông báo toast, bỏ chữ demo trong text hiển thị |

## Kiểm tra

- `npx tsc --noEmit` và `npm run lint` (apps/web) đều sạch.
- Sửa lỗi phiên trước để lại: `Footer` dùng `router` sau khi bị bỏ khai báo; thêm lại `useRouter()`.
- Chưa chạy Playwright e2e.

## Còn lại, chưa đụng tới

- Tên nội bộ còn chữ "demo": component `DemoNote`, class `.demo-note`, `.demo-toolbar` (globals.css, nay không còn dùng), `.auth-demo`, `.product-seller-demo`, DB IndexedDB `reown-demo-v2` (đổi sẽ mất dữ liệu đã lưu của người dùng). `resetDemo` trong `mocks/store.tsx` không còn nơi gọi.
- `seller-profile-screen.tsx`: `sampleReviews`, "12 giao dịch", "TP. Hồ Chí Minh" và nhãn "Đã xác thực danh tính" đang là dữ liệu cứng; cần dữ liệu thật hoặc ẩn khi chạy thật.
- `review-dialog.tsx`: nút "Thêm nhận xét gợi ý" điền sẵn câu mẫu, cân nhắc bỏ.
- `purchase.css` dòng 31 có `content: "–"`.
- Phần việc API, CI, Dependabot của phiên 2026-12-15 nằm ở `context.md` trên nhánh `chore/cleanup-legacy`.

## Dark mode (2026-12-16)

- Theme lưu ở `localStorage["reown-theme"]` (`light` | `dark`); chưa chọn thì theo `prefers-color-scheme`. Script nội tuyến trong `app/layout.tsx` đặt `data-theme` trên `<html>` trước khi vẽ để không nháy.
- Nút đổi theme: `components/layout/theme-toggle.tsx`, đặt đầu `.header-actions` trong `site-shell.tsx`.
- Token tối: khối `:root[data-theme="dark"]` trong `app/globals.css`. Token mới (đủ cả hai theme): `--on-foreground`, `--on-brand`, `--search-border`, `--placeholder`, `--skeleton`, `--success-soft`, `--danger-soft`, `--overlay`, `--shadow-dialog`, `--shadow-hover`, `--nav-link`, `--muted-strong`.
- Màu cứng trong CSS của home, products, browse, account, admin, auth, purchase, selling đã đổi sang token hoặc `color-mix`.
- Đã kiểm tra: `tsc` và `eslint` sạch. `next build` không chạy được trên máy này (thiếu `@next/swc-win32-x64-msvc`, lỗi `__dirname` ở `next.config.ts`), nên chưa xem bằng mắt ở theme tối và chưa đo tương phản.
- Còn lại: logo dạng ảnh nếu là chữ đen cần bản sáng; `.hackathon-card` giữ nền trắng; toast "đã lưu" giữ màu tối cố định; `#ff3b30` (giá) giữ nguyên.

---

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
