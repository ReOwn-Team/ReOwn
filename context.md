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
