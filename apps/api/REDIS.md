# Redis cho API

Redis dùng cho rate limit auth chia sẻ giữa các instance và cung cấp `RedisService` để cache JSON có TTL. Session và refresh-token hash tiếp tục lưu trong PostgreSQL; hồ sơ và quyền truy cập không được cache tự động.

## Chạy local

Từ repository root, với Docker Compose:

```bash
docker compose -f apps/api/compose.redis.yaml up -d
```

Thêm vào `apps/api/.env`, rồi khởi động lại API:

```dotenv
REDIS_URL=redis://127.0.0.1:6379
REDIS_KEY_PREFIX=reown:development:
```

Nếu API cũng chạy trong container cùng mạng Compose, dùng hostname `redis` thay cho `127.0.0.1`. Compose chỉ xuất cổng Redis lên loopback, có healthcheck, AOF và volume để lưu dữ liệu qua lần khởi động lại. Chính sách `noeviction` tránh tự xóa bộ đếm rate limit khi đầy bộ nhớ.

Redis được quản lý bên ngoài có thể dùng `rediss://username:password@host:port/0` để bật TLS. Không commit URL chứa mật khẩu. Các instance cùng môi trường dùng cùng URL và `REDIS_KEY_PREFIX`; các môi trường khác dùng prefix khác nhau.

Khi `REDIS_URL` bỏ trống, API dùng bộ đếm trong RAM và các thao tác cache trở thành cache miss/no-op. Cách này phù hợp local một instance. Cấu hình Redis cho môi trường chạy nhiều instance. Khi URL được đặt, API phải kết nối Redis thành công mới khởi động; không tự chuyển sang bộ đếm RAM nếu Redis lỗi.

## Rate limit

- Đăng ký + đăng nhập: chung 10 request/15 phút/IP, namespace `rate-limit:credentials:`.
- Refresh + đăng xuất: chung 60 request/15 phút/IP, namespace `rate-limit:sessions:`.
- Vượt giới hạn trả `429` và `Retry-After` như trước.
- Redis lỗi trong khi API chạy: request auth trả `503`, không đi tiếp vào controller. Client tự kết nối lại; mỗi lệnh giới hạn chờ 2 giây, không xếp hàng lệnh khi mất kết nối.
- `/api/v1/health` vẫn chỉ báo liveness của API. Có thể dùng `RedisService.ping()`/`ready` để kiểm tra riêng kết nối Redis.

## Cache trong service khác

Import `RedisModule` trong feature module rồi inject `RedisService`:

```ts
const cached = await redis.getJson<{ count: number }>("catalog:count");
await redis.setJson("catalog:count", { count: 42 }, 60); // TTL: giây
await redis.deleteCache("catalog:count");
```

Cache dùng namespace `cache:` riêng. TTL phải là số nguyên dương. Các hàm cache báo lỗi khi Redis đã cấu hình nhưng không sẵn sàng; feature dùng cache tùy chọn có thể tự xử lý lỗi tại chỗ gọi.

## Kiểm thử

```bash
npm --prefix apps/api test
npm --prefix apps/api run test:redis
```

`test:redis` cần binary `redis-server` trong PATH, hoặc truyền đường dẫn qua `REDIS_SERVER`. Runner tự chạy Redis riêng trên cổng tạm, không lưu dữ liệu, thay Prisma bằng mock; không đọc/kết nối database hoặc Redis thật trong `.env`. Kiểm tra cache/TTL/xóa, rate limit qua hai instance, bộ đếm sau restart, và lỗi Redis. Redis child cùng các API instance được dừng khi kết thúc. Unit/HTTP/contract tests luôn tắt kết nối Redis bên ngoài.
