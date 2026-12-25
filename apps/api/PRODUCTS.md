# Tin đăng sản phẩm

Đăng bán thật dùng PostgreSQL và ảnh trong Cloudflare R2. Web gọi qua BFF; Bearer token không đi vào browser. Đơn hàng/thanh toán vẫn chưa nối backend, nên tin thật chưa cho tạo đơn mô phỏng.

## Chạy

```bash
npm --prefix apps/api install
npm --prefix apps/api run prisma:generate
npm --prefix apps/api run prisma:deploy
npm --prefix apps/api run build
```

Migration `20261031010000_product_listings` bổ sung khu vực, giao nhận, thời gian, hash chống gửi trùng và index; thêm sáu danh mục nếu slug chưa tồn tại. Không xóa dữ liệu cũ.

Cấu hình các biến server-only trong `apps/api/.env`:

```dotenv
R2_ACCOUNT_ID=<cloudflare-account-id>
R2_BUCKET=<bucket-name>
R2_ACCESS_KEY_ID=<s3-access-key-id>
R2_SECRET_ACCESS_KEY=<s3-secret-access-key>
R2_KEY_PREFIX=products
```

Dùng S3 API token có quyền **Object Read & Write** giới hạn ở bucket này. Không đặt credential trong biến `NEXT_PUBLIC_*` hoặc gửi vào chat. SDK dùng endpoint `https://<account-id>.r2.cloudflarestorage.com`, region `auto`, theo [hướng dẫn Cloudflare](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/). Bucket có thể giữ riêng tư; API đọc ảnh rồi trả qua URL cũ `/api/product-images/:id`, nên không cần public bucket hoặc CORS browser→R2.

Upload mới mặc định chỉ ghi R2. Thiếu/lỗi cấu hình trả 503; không fallback ghi ảnh lên disk. `R2_ENDPOINT` chỉ chấp nhận hostname R2 của đúng account; endpoint HTTP loopback chỉ có trong test. Credential/error SDK không được đưa vào response/log.

Ảnh local cũ vẫn đọc được. `PRODUCT_UPLOAD_DIR` chỉ còn dùng cho ảnh cũ (mặc định `.data/product-images` tính từ working directory). Chuyển ảnh cũ sang R2 sau khi build:

```bash
npm --prefix apps/api run images:migrate:r2
npm --prefix apps/api run images:migrate:r2 -- --apply
```

Lệnh đầu chỉ đếm/dry run. `--apply` copy ảnh sang R2 và đổi object key trong database, giữ nguyên URL ảnh; không xóa file local gốc. Sao lưu cả database và file local trước khi migrate. Không cần migration database mới để đổi storage. Key trong database phân biệt `r2:products/...` với key local cũ.

Ảnh JPEG/PNG/WebP tối đa 5 MiB, 1–6 ảnh/tin. Guard xác thực chạy trước multipart interceptor. Giới hạn 40 triệu pixel; kiểm tra format thực, từ chối ảnh giả/SVG/ảnh động, xoay đúng chiều, bỏ metadata và nén WebP tối đa 2000×2000. Object key UUID do server tạo; không dùng filename/path từ client. Object R2 mới được dọn nếu transaction thất bại; ảnh cũ không còn dùng được xóa sau commit. Ảnh có URL công khai; ẩn tin không biến ảnh đã công bố thành dữ liệu riêng tư.

Web BFF giới hạn multipart 32 MiB và JSON trạng thái 16 KiB. Hạ tầng web/ingress cần cho phép body này (ví dụ giới hạn body của một số serverless platform thấp hơn); chạy Node server cho cấu hình local hiện tại.

## API v1

| Method | Path | Quyền |
| --- | --- | --- |
| GET | `/products` | Công khai, tối đa 100 tin `published` mới nhất |
| GET | `/products/:id` | Công khai; tin ẩn/đã bán trả 404 |
| GET | `/products/mine` | Bearer; tối đa 100 tin của chính mình |
| GET | `/products/mine/:id` | Bearer; đúng chủ sở hữu, sai chủ trả 404 |
| POST | `/products` | Bearer; multipart `data` JSON + `files` |
| PUT | `/products/:id` | Bearer; thay nội dung/ảnh của tin chưa bán |
| PATCH | `/products/:id/status` | Bearer; `published`, `hidden`, `sold` |
| GET | `/product-images/:id` | Ảnh WebP công khai |

DTO/response được công bố trong OpenAPI và contract TypeScript. `images` trong `data` là danh sách có thứ tự gồm `{upload: 0}` (index trong files) hoặc `{id: "uuid"}` (ảnh đã có của chính tin đang sửa). Client không được chỉ định seller, trạng thái hay URL ảnh tùy ý khi tạo. Category phải đang active. Một tin tương ứng một sản phẩm (`amount=1`).

`requestId` UUID từ browser là idempotency key/id sản phẩm khi tạo. Cùng key + cùng dữ liệu/bytes ảnh trả cùng tin; cùng key với nội dung khác trả 409. Hai request đồng thời không tạo hai tin. Update và đổi trạng thái khóa dòng sản phẩm trong transaction; tin `sold` không sửa/mở lại được. Các trạng thái khác không ngăn đọc ảnh đã công bố qua URL cũ.

## Web

- Form tạo/sửa, ảnh bìa/thứ tự/xóa/thêm ảnh, chờ upload, lỗi giữ nguyên nội dung.
- Bản nháp và ảnh preview nằm trong IndexedDB riêng, key theo user ID và tin. Không dùng bản nháp demo cũ để tự đăng dữ liệu lên server.
- Tin mới xuất hiện trong catalog API, quản lý tin và URL chi tiết mở được từ browser khác. Catalog mẫu cũ vẫn được giữ cho phần trải nghiệm marketplace chưa nối API.
- Đăng xuất hoặc phiên hết hạn không cho tài khoản khác sửa tin; API luôn kiểm tra quyền độc lập với UI.

## Kiểm thử

```bash
npm --prefix apps/api test
npm --prefix apps/web run build
PW_CHROMIUM=/path/to/chromium npm --prefix apps/web run test:selling:live
```

Runner tạo PostgreSQL + API + endpoint S3 giả lập cô lập, dùng Redis prefix riêng và Chromium thật. Kiểm tra bản nháp/reload, upload/ảnh bìa, signed S3 PUT/GET/DELETE, public access, edit/hide/republish/sold, chặn người khác, file giả và idempotency đồng thời; dọn dẹp khi xong. Không dùng database `.env` của ứng dụng.

## Dev và build

`npm run dev` tự generate Prisma rồi chạy watch với `tsconfig.dev.json`, output `.dev-dist`. `npm run build` tự generate Prisma, output `dist` và kiểm tra entry point/Prisma client sau build. Hai output tách biệt để một lần build không xóa file đang dùng bởi watch. Sau khi cập nhật cấu hình này, dừng command dev cũ và chạy lại `npm --prefix apps/api run dev`.

`npm --prefix apps/web run test:api:watch` kiểm tra build khi watch đang chạy, hai lần incremental restart và toàn luồng đăng bán qua endpoint S3 cô lập.

Photo submission now requires original capture time and GPS, including HEIC support. New/edited listings remain private until an admin decision. AI reports contain observations only. See [product inspection setup and APIs](INSPECTION.md).
