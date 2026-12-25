# API tài khoản cá nhân

Đăng ký, đăng nhập bằng email/SĐT và mật khẩu, refresh phiên, đăng xuất và xem/sửa hồ sơ của chính mình. Không có API quản trị users.

> Backend dùng URI versioning: tiền tố hiện tại là **`/api/v1`**, không phải `/api`. Cần áp dụng migration session family và đăng nhập lại: access token cũ không có `sid` sẽ bị từ chối. Không chạy migration lên database có dữ liệu trước khi sao lưu và kiểm tra dữ liệu trùng.

## Chuẩn bị và chạy

Chạy các lệnh trong `apps/api`:

```bash
npm install
openssl rand -hex 32
```

Giữ `DATABASE_URL` trỏ tới database development trong `.env`. Đặt kết quả sinh khóa vào `JWT_SECRET`; không dùng khóa trong test hay commit khóa. Thêm cấu hình sau cho HTTP local:

```dotenv
CLIENT_ORIGIN=http://localhost:3001
COOKIE_SECURE=false
COOKIE_SAMESITE=lax
```

`COOKIE_SECURE=false` là lựa chọn **tường minh chỉ cho localhost development**. Mặc định cookie luôn Secure. Trong production, bắt buộc `NODE_ENV=production`, `CLIENT_ORIGIN` là origin HTTPS thật, và cookie Secure. API từ chối khởi động khi cấu hình không an toàn.

| Biến              | Giá trị mặc định / quy tắc                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`    | Bắt buộc; PostgreSQL                                                                                               |
| `JWT_SECRET`      | Bắt buộc, ít nhất 32 byte sau trim; dùng khóa ngẫu nhiên đủ mạnh                                                   |
| `CLIENT_ORIGIN`   | Dev: `http://localhost:5173`; production bắt buộc cấu hình HTTPS; origin chính xác, không có path hay dấu `/` cuối |
| `COOKIE_SECURE`   | `true`; `false` chỉ được dùng khi không phải production và origin là localhost/loopback                            |
| `COOKIE_SAMESITE` | `lax`; nhận `strict`, `lax`, `none`; `none` bắt buộc Secure                                                        |
| `PORT`            | `3000`                                                                                                             |

Frontend/backend khác **origin** nhưng cùng **site**, ví dụ HTTPS `app.example.com` và `api.example.com`, thường vẫn dùng `lax`. Nếu thực sự khác site thì cần `none` + HTTPS; trình duyệt vẫn có thể chặn cookie bên thứ ba. Ưu tiên triển khai cùng site khi có thể.

Sau khi kiểm tra và sao lưu database:

```bash
npm run prisma:deploy
npm run prisma:generate
npm run dev
```

Chạy từ `apps/api` để dotenv đọc đúng `.env`. Swagger nằm ở `/docs`. Các thao tác cookie trong Swagger vẫn chịu kiểm tra Origin như mọi client khác; Swagger chạy ở origin backend khác `CLIENT_ORIGIN` sẽ bị từ chối. Dùng curl với header tường minh hoặc thử từ frontend được cho phép, không tắt CSRF để vượt lỗi.

### Kết nối Supabase khi mạng chỉ có IPv4

Nếu gặp `ENETUNREACH` với địa chỉ IPv6 ở cổng 5432, endpoint direct `db.<project-ref>.supabase.co` có thể chỉ có IPv6. Mở **Supabase → Connect → Session pooler**, sao chép đúng connection string của project vào `DATABASE_URL`, rồi khởi động lại API. Session pooler dùng cổng **5432**, username dạng **`postgres.<project-ref>`**; giữ nguyên mật khẩu database. Host pooler phụ thuộc project/region, cần lấy từ Dashboard.

Kiểm tra kết nối bằng lệnh chỉ đọc, không in mật khẩu:

```bash
npm run db:check
```

Tham khảo [hướng dẫn kết nối PostgreSQL của Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres).

### Migration và dữ liệu cũ

- `20261027000000_unique_user_identifiers`: trim/chuyển email về chữ thường, trim SĐT, tạo unique index. Các request đăng ký đồng thời không thể tạo email/SĐT trùng.
- `20261027010000_session_families`: thêm `sessions.family_id`, gán `family_id = id` cho các phiên có sẵn, thêm index. Không xóa/reset bảng hay dữ liệu.

Migration chạy trong transaction. Dữ liệu email/SĐT trùng sau chuẩn hóa sẽ làm migration thất bại và rollback, không tự gộp/xóa tài khoản. Kiểm tra trước bằng SQL chỉ đọc:

```sql
SELECT lower(btrim(email)) AS normalized_email, count(*)
FROM users
GROUP BY lower(btrim(email))
HAVING count(*) > 1;

SELECT btrim(phone) AS normalized_phone, count(*)
FROM users
GROUP BY btrim(phone)
HAVING count(*) > 1;
```

Nếu Prisma ghi nhận migration thất bại, cần xử lý dữ liệu và trạng thái migration trước khi chạy lại; không reset database để vượt lỗi. SĐT phải ở dạng quốc tế E.164, ví dụ `+84901234567`; dữ liệu cũ dạng `0901234567` cần chuẩn hóa theo nghiệp vụ trước khi mở đăng ký. Migration không đoán mã quốc gia. Hash mật khẩu cũ không được tự chuyển đổi.

Nếu đăng ký/đăng nhập báo `P2022` với `sessions.family_id`, kiểm tra `npm run prisma:status` trên đúng database trong `.env`. Sau khi sao lưu, chạy `npm run prisma:deploy` để áp dụng migration còn thiếu. Không cần reset database hay tạo lại bảng. Nếu lần đăng ký lỗi đã tạo tài khoản nhưng chưa tạo được phiên, hãy đăng nhập bằng thông tin vừa đăng ký; đăng ký lại có thể báo email/SĐT đã tồn tại.

## Endpoint

| Method  | Endpoint đầy đủ          | Bảo vệ                                 | Thành công                                           |
| ------- | ------------------------ | -------------------------------------- | ---------------------------------------------------- |
| `POST`  | `/api/v1/users/register` | Origin + header client                 | `202`, challenge OTP; chưa tạo user/phiên/cookie      |
| `POST`  | `/api/v1/users/login`    | Origin + header client                 | `202`, challenge OTP; chưa cấp token/cookie      |
| `POST`  | `/api/v1/auth/refresh`   | Origin + header client + cookie        | `200`, hồ sơ + access token mới, xoay refresh cookie |
| `POST`  | `/api/v1/auth/logout`    | Origin + header client + cookie nếu có | `204`, thu hồi nhóm phiên tương ứng và xóa cookie    |
| `GET`   | `/api/v1/users/me`       | Bearer access token + phiên còn active | `200`, hồ sơ của người gọi                           |
| `PATCH` | `/api/v1/users/me`       | Bearer access token + phiên còn active | `200`, hồ sơ sau cập nhật                            |

Các POST đăng ký/đăng nhập/OTP/refresh/logout đều yêu cầu:

```http
Origin: http://localhost:3001
X-ReOwn-Client: web
```

Giá trị Origin phải khớp `CLIENT_ORIGIN`. Trình duyệt tự đặt Origin; frontend chỉ đặt header `X-ReOwn-Client`. Request thiếu/sai một trong hai header trả `403`, không chỉ dựa vào SameSite. CORS chỉ cho đúng origin với credentials, không dùng wildcard. curl và client không phải trình duyệt cũng phải gửi hai header này.

### Đăng ký và đăng nhập

Ví dụ local, tạo cookie jar tạm để curl giữ refresh cookie. Không commit hoặc chia sẻ cookie jar:

```bash
COOKIE_JAR=$(mktemp)

curl -i -c "$COOKIE_JAR" -X POST http://localhost:3000/api/v1/users/register \
  -H 'Origin: http://localhost:3001' \
  -H 'X-ReOwn-Client: web' \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Nguyễn An","email":"an@example.com","phone":"+84901234567","password":"A-long-demo-password-123"}'
```

Đăng ký bắt buộc `displayName` (trim, 1–100 ký tự), `email` hợp lệ (trim, chữ thường, tối đa 254 ký tự), `phone` E.164 (dấu `+` và 8–15 chữ số, đầu khác 0), `password` (12–128 ký tự, không trim/cắt).

Server gán `role = "user"`, `status = "active"`, `phoneVerified = 0`, `emailVerified = 1`, `kycStatus = 0`. Client không được truyền các trường này. Tài khoản chỉ được tạo sau OTP email đúng; SĐT và danh tính chưa được xác minh.

Đăng nhập bằng email hoặc SĐT trong `identifier`:

```bash
curl -i -c "$COOKIE_JAR" -X POST http://localhost:3000/api/v1/users/login \
  -H 'Origin: http://localhost:3001' \
  -H 'X-ReOwn-Client: web' \
  -H 'Content-Type: application/json' \
  -d '{"identifier":"an@example.com","password":"A-long-demo-password-123"}'
```

Có thể thay `identifier` bằng `+84901234567`. Để tương thích client cũ, body `{ "email": ..., "password": ... }` hoặc `{ "phone": ..., "password": ... }` cũng được nhận. Chỉ gửi một kiểu định danh; body mơ hồ hoặc có trường lạ bị từ chối.

Email/SĐT không tồn tại, mật khẩu sai và tài khoản không active đều trả cùng `401 Invalid credentials`. Đăng nhập nhận mật khẩu 1–128 ký tự để kiểm tra hash cũ; mật khẩu mới vẫn phải theo quy tắc đăng ký.

Verify OTP/refresh trả JSON gồm `user`, `accessToken`, `tokenType = "Bearer"`, `expiresIn = 900`. Không có refresh token, password hash hay session hash trong JSON. Các response thành công dùng `Cache-Control: no-store`.

### Xác nhận OTP

Register/login trả 202 `{requiresOtp, challengeId, emailHint, expiresIn, resendAfter}`. Dùng mã nhận được trong email để hoàn tất:

```bash
curl -i -c "$COOKIE_JAR" -X POST http://localhost:3000/api/v1/auth/otp/verify \
  -H 'Origin: http://localhost:3001' \
  -H 'X-ReOwn-Client: web' \
  -H 'Content-Type: application/json' \
  -d '{"challengeId":"<id-from-202-response>","code":"<6-digit-email-code>"}'
```

Chỉ response verify thành công mới cấp token và cookie. Gửi lại dùng `/api/v1/auth/otp/resend`. Cấu hình Resend/Redis và giới hạn tại [OTP.md](OTP.md).

### Refresh và logout

```bash
curl -i -b "$COOKIE_JAR" -c "$COOKIE_JAR" -X POST http://localhost:3000/api/v1/auth/refresh \
  -H 'Origin: http://localhost:3001' \
  -H 'X-ReOwn-Client: web'

curl -i -b "$COOKIE_JAR" -c "$COOKIE_JAR" -X POST http://localhost:3000/api/v1/auth/logout \
  -H 'Origin: http://localhost:3001' \
  -H 'X-ReOwn-Client: web'

rm -f "$COOKIE_JAR"
```

- Refresh cookie có `HttpOnly`, mặc định `Secure`, `SameSite=lax`, không có Domain (host-only), path `/api/v1/auth`. Tên khi Secure là `__Secure-reown_refresh`; localhost opt-in HTTP dùng `reown_refresh`.
- Mỗi lần đăng nhập tạo một **session family** mới. Refresh token là 32 byte ngẫu nhiên, chỉ SHA-256 hash được lưu vào `sessions.refresh_token_hash`.
- Thời hạn phiên tuyệt đối là **30 ngày từ lần đăng nhập**, không kéo dài khi refresh. Cookie hết hạn theo thời hạn này.
- Refresh khóa family trong transaction PostgreSQL, thu hồi token cũ và tạo token mới trong cùng family. Lịch sử hash cũ được giữ để phát hiện replay.
- Nếu token cũ bị tái sử dụng, backend commit việc thu hồi tất cả token còn sống trong family rồi mới trả `401`. Phiên đăng nhập khác không bị ảnh hưởng.
- Logout thu hồi family tương ứng cookie, kể cả cookie chứa token đã xoay. Thiếu/không biết cookie vẫn trả `204` và xóa cookie; không yêu cầu access token còn hạn.
- Access token có `sub = user ID` và `sid = family ID`. Guard kiểm tra family chưa hết hạn/thu hồi và user còn active ở mỗi request. Logout/replay vì vậy chặn cả access token chưa hết 15 phút.
- Refresh trả `401` sẽ xóa cookie; `403` CSRF và lỗi server bất ngờ không xóa cookie. Không tự retry refresh khi lỗi mạng: backend có thể đã commit rotation nhưng response bị mất; dùng lại token cũ có thể kích hoạt replay protection và buộc đăng nhập lại.

### Xem và sửa hồ sơ

Lấy access token từ response và gán biến shell `ACCESS_TOKEN` trước khi gọi:

```bash
curl -i http://localhost:3000/api/v1/users/me \
  -H "Authorization: Bearer ${ACCESS_TOKEN}"

curl -i -X PATCH http://localhost:3000/api/v1/users/me \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Tên mới"}'
```

Đây là xác thực Bearer, không lấy danh tính từ refresh cookie hay ID client gửi. Hồ sơ gồm `id`, `displayName`, `avatarKey`, `email`, `phone`, cờ xác minh/KYC, `role`, `status`; không phải hồ sơ công khai.

PATCH chỉ nhận `displayName`. Không nhận `id`, `role`, `status`, cờ xác minh, mật khẩu, email/SĐT hoặc `avatarKey`. Đổi email/SĐT cần xác minh; đổi ảnh cần kiểm tra quyền sở hữu object. Không có endpoint danh sách users, đọc/sửa user theo ID hoặc admin.

## Tích hợp frontend

Web Next.js dùng BFF cùng origin và phiên Redis phía server; không giữ access token trong browser. Login/register trả challenge OTP, verify mới tạo cookie web HttpOnly; reload phiên còn hạn không yêu cầu mã mới. Chi tiết [SERVER_SESSIONS.md](../web/SERVER_SESSIONS.md) và [OTP.md](OTP.md).

Native/direct API clients phải serialize refresh, giữ cookie an toàn, không tự retry refresh khi mất response và chỉ retry request Bearer một lần sau 401. 403 không kích hoạt refresh. Đăng xuất chỉ hoàn tất sau HTTP 204.

## Lỗi và giới hạn

Khi có `REDIS_URL`, bộ đếm auth dùng Redis để chia sẻ giữa các API instance. Redis mất kết nối trả `503` trước khi xử lý auth; không bỏ qua rate limit. Nếu chưa đặt URL, bộ đếm ở RAM từng process. Xem [cấu hình Redis](REDIS.md).

| HTTP  | Trường hợp                                                                               |
| ----- | ---------------------------------------------------------------------------------------- |
| `400` | Input không hợp lệ hoặc trường ngoài DTO                                                 |
| `401` | Sai credentials, token thiếu/sai/hết hạn, phiên bị thu hồi/replay hoặc user không active |
| `403` | Chính sách CSRF từ chối request; khác với lỗi đăng nhập                                  |
| `404` | Không có route tương ứng                                                                 |
| `409` | Trùng email/SĐT; thông báo không chỉ ra trường cụ thể                                    |
| `429` | Vượt rate limit                                                                          |
| `500` | Lỗi server/database chưa ánh xạ                                                          |
| `503` | Redis lưu rate limit đã cấu hình nhưng không sẵn sàng                                    |

- JWT chỉ chấp nhận HS256, issuer `reown-api`, audience `reown-web`, UUID `sub`/`sid`, thời hạn tối đa 15 phút. Đổi `JWT_SECRET` làm token cũ không hợp lệ.
- Giữ scrypt hiện có với salt ngẫu nhiên 16 byte riêng mỗi hash, `N=32768, r=8, p=3`, key 64 byte và `timingSafeEqual`; định dạng `scrypt$32768$8$3$saltHex$keyHex`. Không thêm Argon2id/native dependency trong lần thay đổi này. Nếu chuyển Argon2id sau, phải tiếp tục verify hash scrypt cũ và rehash sau đăng nhập thành công, không ghi đè hàng loạt mật khẩu.
- Đăng ký/đăng nhập dùng chung **10 request/15 phút/IP**; refresh/logout dùng bộ đếm khác, chung **60 request/15 phút/IP**. Tính cả thành công và lỗi. `/users/me` không dùng các bộ đếm này.
- Rate limit dùng Redis chung khi đặt `REDIS_URL`; nếu bỏ trống, dùng RAM từng process. Không bật `trust proxy` tùy tiện; cấu hình đúng reverse proxy để nhận IP thật mà không tin header giả.
- Đã có OTP xác minh email khi đăng ký/đăng nhập. Chưa có khôi phục/đổi mật khẩu, SMS, quản trị phiên hay logout toàn bộ thiết bị. Khi bổ sung reset phải có rate limit riêng theo IP/định danh và phản hồi chống dò tài khoản. Không có endpoint giả cho các tính năng chưa triển khai.
- Đăng ký trả `409` vẫn có thể tiết lộ rằng tổ hợp thông tin đã tồn tại; thông báo chung/rate limit không loại bỏ hoàn toàn nguy cơ này.
- Chưa có job dọn session hết hạn. Không xóa lịch sử token trong thời hạn family vì sẽ mất khả năng nhận biết replay. Thêm retention/cleanup theo nhu cầu vận hành.
- Dùng HTTPS khi triển khai; không ghi token, cookie hoặc mật khẩu vào log.

## Cấu trúc và kiểm thử

Swagger/OpenAPI và TypeScript types dùng chung cho Next.js được mô tả tại [OPENAPI.md](OPENAPI.md). UI nằm ở `/docs`, JSON ở `/docs/openapi.json`; bản offline là `openapi.json` và types được sinh vào `shared/api/schema.d.ts`.

Mọi test backend được gom trong `tests/unit/`, `tests/http/`, `tests/integration/` và `tests/contract/`, không đặt trong `src/`. Integration runner nằm tại `tests/integration/auth-db.integration.cjs`; các utility không phải test, như export OpenAPI, ở `scripts/`.

| Đường dẫn trong `src/`               | Vai trò                                               |
| ------------------------------------ | ----------------------------------------------------- |
| `controllers/users.controller.ts`    | Đăng ký/đăng nhập và hồ sơ cá nhân                    |
| `controllers/auth.controller.ts`     | Refresh/logout và quản lý cookie HTTP                 |
| `services/users.service.ts`          | Credentials, profile, tạo access token gắn phiên      |
| `services/sessions.service.ts`       | Tạo phiên, rotation, replay detection, thu hồi family |
| `models/session.model.ts`            | Kiểu session grant và thời hạn phiên                  |
| `dtos/user.dto.ts`                   | Validate input và chuẩn hóa email/SĐT đăng nhập       |
| `providers/password.provider.ts`     | Băm/kiểm tra mật khẩu                                 |
| `providers/access-token.provider.ts` | Ký/xác minh JWT                                       |
| `providers/auth-cookie.provider.ts`  | Validate cấu hình và đọc/ghi/xóa refresh cookie       |
| `guards/access-token.guard.ts`       | Kiểm tra token, phiên và user                         |
| `guards/cookie-csrf.guard.ts`        | Kiểm tra exact Origin + header client                 |
| `config/http.config.ts`              | Cookie parser, CORS và URI versioning                 |
| `modules/users.module.ts`            | Dependency và rate-limit wiring                       |

```bash
npm run prisma:validate
npm run build
npm test
npm run test:db
```

`npm test` gồm unit/HTTP tests, có mock database. `npm run test:db` yêu cầu `initdb`/`postgres` trong PATH và quyền chạy như user thường (PostgreSQL không chạy dưới root). Script tự tạo cluster tạm, chỉ bind loopback trên port tạm, dùng password ngẫu nhiên/SCRAM, áp dụng migrations rồi kiểm tra bằng Prisma thật, bao gồm transaction rollback và refresh/logout tranh chấp. Script không dùng `DATABASE_URL` trong `.env`, không cần Docker, và dừng/xóa cluster trong cleanup. Nếu môi trường/CI chặn tạo process hoặc bind port, bài test này sẽ báo lỗi thay vì dùng database khác.
