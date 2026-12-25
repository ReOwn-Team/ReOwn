# Module backend mẫu: danh mục

> Tài liệu tham khảo của example Category trước đây. Code và module Category không còn trong backend hiện tại; các lệnh gọi `/examples/categories` bên dưới không áp dụng cho phiên bản hiện tại. Xem [API tài khoản cá nhân](USERS.md) để chạy và thử module Users hiện có.

Ví dụ NestJS + Prisma dùng model `Category` hiện có, không thêm bảng hay migration. Luồng xử lý: controller → validation pipe → service → Prisma → PostgreSQL.

> Chỉ dùng để học và phát triển local. Chưa có xác thực/phân quyền; khi bật, mọi người truy cập API đều có thể đọc và ghi danh mục thật. Không bật trên môi trường public. Module này không phải API danh mục production.

## Bật ví dụ

Chạy các lệnh trong thư mục `apps/api`. Dependencies của backend, gồm Prisma, dotenv và Zod, được khai báo trực tiếp trong `apps/api/package.json`; cài bằng `npm install` tại thư mục này. API hiện có module tài khoản cá nhân, nên cần cấu hình `JWT_SECRET` bên cạnh `DATABASE_URL` trước khi khởi động; xem [hướng dẫn users](USERS.md).

Trong file `apps/api/.env` hiện có, giữ `DATABASE_URL` trỏ đến PostgreSQL development và thêm:

```dotenv
ENABLE_EXAMPLE_API=true
```

Database cần có các bảng tương ứng với schema hiện tại. Nếu là database development mới, tạo migration bằng `npm run prisma:migrate -- --name init`. Nếu database đã có dữ liệu, kiểm tra migration/baseline trước; không reset database chỉ để chạy ví dụ.

```bash
npm run prisma:generate
npm run dev
```

API mặc định chạy tại `http://localhost:3000`; nếu đã đặt `PORT`, thay port trong các ví dụ bên dưới. Khi tắt `ENABLE_EXAMPLE_API` hoặc đặt khác `true`, các route mẫu không được đăng ký. Cần khởi động lại API sau khi đổi biến môi trường.

## Các file cần xem

| File                                       | Vai trò                                             |
| ------------------------------------------ | --------------------------------------------------- |
| `src/modules/categories.module.ts`         | Đăng ký controller/service và import `PrismaModule` |
| `src/routes/categories.controller.ts`      | Khai báo route, validate body/query và UUID         |
| `src/services/categories.service.ts`       | Query database và chuyển lỗi Prisma sang lỗi HTTP   |
| `src/dtos/category.dto.ts`                 | Schema Zod và kiểu TypeScript cho input             |
| `src/pipes/zod-validation.pipe.ts`         | Pipe validation có thể tái sử dụng                  |
| `src/prisma/prisma.module.ts`              | Chia sẻ cùng một Prisma provider giữa các module    |
| `src/services/categories.service.spec.ts`  | Unit test service với Prisma mock                   |
| `src/routes/categories.controller.spec.ts` | Test HTTP với Prisma mock, không cần database       |

Ví dụ ưu tiên cấu trúc theo tầng có sẵn và bổ sung thư mục khi chưa có nơi phù hợp:

- `routes/`: controller và route HTTP.
- `services/`: logic nghiệp vụ và truy vấn dữ liệu.
- `prisma/`: kết nối database và module cung cấp Prisma service dùng chung.
- `dtos/` (bổ sung): cấu trúc và validation cho dữ liệu đầu vào API; không gộp DTO vào `models/`.
- `pipes/` (bổ sung): pipe xử lý/validate tham số trước khi vào controller.
- `modules/` (bổ sung): ghép controller/service thành NestJS module; không đặt module trong `routes/`.

Các thư mục bạn đã tạo vẫn được giữ nguyên: `models/` dành cho model/domain type viết tay khi cần; model database hiện do Prisma sinh trong `generated/`. `providers/` dành cho các dependency provider dùng chung khi cần; `middlewares/` dành cho xử lý request trước controller; `transactions/` dành cho thao tác database cần tính nguyên tử qua nhiều bước. Ví dụ hiện tại chưa cần thêm file vào các thư mục này.

## Gọi API

| Method  | Route                                 | Kết quả                                           |
| ------- | ------------------------------------- | ------------------------------------------------- |
| `GET`   | `/examples/categories?skip=0&take=20` | Mảng danh mục, sắp xếp theo `sortOrder`, rồi `id` |
| `GET`   | `/examples/categories/:id`            | Một danh mục theo UUID                            |
| `POST`  | `/examples/categories`                | Tạo danh mục, trả HTTP 201                        |
| `PATCH` | `/examples/categories/:id`            | Cập nhật một phần danh mục, trả HTTP 200          |

Lấy danh sách:

```bash
curl 'http://localhost:3000/examples/categories?skip=0&take=20'
```

Tạo danh mục:

```bash
curl -X POST http://localhost:3000/examples/categories \
  -H 'Content-Type: application/json' \
  -d '{"name":"Đồ điện tử","slug":"do-dien-tu","description":"Thiết bị đã qua sử dụng","sortOrder":0,"isActive":true}'
```

Body khi tạo bắt buộc có `name` và `slug`. Các trường tùy chọn gồm `description`, `parentId`, `sortOrder`, `isActive`. `parentId` phải là UUID của danh mục đã tồn tại hoặc `null`; bỏ trống để tạo danh mục gốc.

Lấy UUID từ response tạo danh mục để gọi GET/PATCH. Ví dụ dưới dùng biến shell `CATEGORY_ID`; gán UUID thực tế trước khi chạy:

```bash
curl "http://localhost:3000/examples/categories/${CATEGORY_ID}"

curl -X PATCH "http://localhost:3000/examples/categories/${CATEGORY_ID}" \
  -H 'Content-Type: application/json' \
  -d '{"description":null,"isActive":false}'
```

## Quy tắc và lỗi

- `name`: không rỗng sau khi trim, tối đa 100 ký tự.
- `slug`: tối đa 120 ký tự, gồm chữ thường ASCII/số, ngăn cách bằng dấu `-`. Schema hiện tại chưa có unique constraint cho slug; ví dụ này không đảm bảo slug duy nhất.
- `description`: tối đa 5.000 ký tự hoặc `null` để xóa nội dung.
- `sortOrder`: số nguyên từ 0 đến 2.147.483.647; `isActive`: boolean.
- Query `skip`: số nguyên 0–10.000, mặc định 0; `take`: số nguyên 1–100, mặc định 20.
- Trường ngoài DTO bị từ chối, không truyền thẳng body tùy ý vào Prisma.
- PATCH phải có ít nhất một trường hợp lệ. Không cho đổi `parentId` trong ví dụ để tránh tạo chu trình danh mục.
- Không có endpoint xóa; việc xóa danh mục liên quan sản phẩm cần quy tắc nghiệp vụ riêng.

| HTTP  | Trường hợp                                                         |
| ----- | ------------------------------------------------------------------ |
| `400` | Input/query không hợp lệ, UUID sai hoặc danh mục cha không tồn tại |
| `404` | Không có danh mục tương ứng; hoặc route mẫu đang tắt               |
| `500` | Lỗi server/database chưa được ánh xạ; xem log server               |

Lỗi Zod có dạng:

```json
{
    "message": "Validation failed",
    "errors": [
        {
            "field": "slug",
            "message": "Use lowercase words separated by hyphens"
        }
    ]
}
```

## Kiểm tra và tạo module tiếp theo

```bash
npm test
npm run build
```

Tests mock Prisma nên không kết nối hoặc ghi vào PostgreSQL. Chúng kiểm tra request HTTP thật, validation, phân trang và ánh xạ lỗi; không thay thế kiểm thử tích hợp với database.

Để tạo API tiếp theo, thêm controller trong `routes/`, service trong `services/`, DTO trong `dtos/` và module trong `modules/`. Module import `PrismaModule`, controller nhận DTO qua pipe trong `pipes/`, service giữ logic nghiệp vụ và gọi Prisma. Nếu xuất hiện loại file chưa có thư mục phù hợp, có thể tạo thêm thay vì ép vào thư mục hiện có. Trước khi đưa API ghi dữ liệu lên production, thêm xác thực/phân quyền và kiểm thử các ràng buộc nghiệp vụ phù hợp.
