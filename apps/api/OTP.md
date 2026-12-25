# OTP email qua Resend

Đăng ký và đăng nhập đều gồm **mật khẩu + OTP email**. Resend chỉ gửi email; server tự sinh/kiểm tra mã. Không có đường HTTP bỏ qua OTP để nhận token từ `/users/register` hoặc `/users/login`.

## Cấu hình

Trong `apps/api/.env`:

```dotenv
RESEND_API_KEY=<secret>
RESEND_FROM="ReOwn <no-reply@verified-domain>"
REDIS_URL=redis://127.0.0.1:6379
```

Sender phải thuộc domain đã xác thực trên Resend, theo [Send Email](https://resend.com/docs/api-reference/emails/send-email). Key/sender chỉ nằm ở API. `OTP_SECRET` tùy chọn là secret mạnh ít nhất 32 ký tự, dùng chung giữa các replica; khi không đặt, key OTP được tách theo context từ `JWT_SECRET`. Không đặt secret rỗng hoặc đưa vào `NEXT_PUBLIC_*`. Restart API sau khi đổi `.env`.

Redis bắt buộc cho OTP; không fallback sang bộ nhớ. Thiếu cấu hình email/Redis trả 503 và không tạo phiên. `RESEND_TEST_ENDPOINT` chỉ được dùng trong NODE_ENV=test và chỉ HTTP loopback; production luôn gọi `https://api.resend.com/emails`.

## Contract API v1

Tất cả POST bên dưới yêu cầu exact `Origin` và `X-ReOwn-Client: web`. Response không cache.

1. `POST /users/register`: DTO đăng ký cũ. Trả **202 OtpChallenge**, chưa tạo user/session/cookie. Email hoặc số điện thoại đã tồn tại trả 409 chung.
2. `POST /users/login`: DTO identifier/password cũ. Kiểm tra mật khẩu rồi gửi đến email của tài khoản (kể cả đăng nhập bằng SĐT). Trả **202 OtpChallenge**, chưa cấp token/cookie. Credentials sai/không active trả cùng 401.
3. `POST /auth/otp/verify`: `{ "challengeId": "...", "code": "123456" }`. Mã đúng trả 200 `AuthResponse`, refresh token chỉ trong HttpOnly cookie. Đăng ký tạo user và session trong cùng transaction; `emailVerified=1`, `phoneVerified=0`, `kycStatus=0`. Đăng nhập kiểm tra lại status/email/password fingerprint trước khi cấp phiên.
4. `POST /auth/otp/resend`: `{ "challengeId": "..." }`. Trả 202 challenge cùng ID, mã mới vô hiệu hóa mã cũ. Nhập sai trước đó vẫn được tính, không reset số lần thử.

`OtpChallenge` chỉ chứa `requiresOtp: true`, `challengeId`, `emailHint` đã che bớt, `expiresIn` và `resendAfter`. Không trả OTP, mật khẩu hay user/token vào response bắt đầu.

## Giới hạn và lưu trữ

- Mã ngẫu nhiên 6 chữ số, TTL 5 phút, tối đa 5 lần nhập sai/challenge.
- Gửi lại cách ít nhất 60 giây; tối đa 5 email/giờ/địa chỉ, dùng chung giữa đăng ký/đăng nhập/gửi lại.
- Register/login giữ giới hạn 10 request/15 phút theo IP/định danh BFF đã ký. Verify/resend chia bucket riêng 30 request/15 phút. 429 trả `Retry-After`.
- Redis chỉ giữ HMAC của mã, không giữ OTP/plaintext password. Pending payload (password hash và thông tin đăng ký) mã hóa AES-256-GCM, gắn với challenge ID bằng AAD.
- Verify consume nguyên tử trong Redis; hai request đúng đồng thời chỉ một request tạo được phiên. Mã đã dùng/đã hết hạn/sai đều trả 401.
- Resend dùng version CAS, nên không phát hai email khi nhiều instance gửi lại cùng lúc. Không giữ challenge có thể kích hoạt nếu gửi email thất bại. Quota vẫn được giữ để tránh retry spam.
- Resend API request có Idempotency-Key riêng theo lần gửi; không log mã, key hoặc toàn bộ payload.
- Mã được consume trước khi thực hiện DB; nếu DB lỗi, người dùng cần bắt đầu lại, không replay mã có kết quả chưa rõ.

## Web BFF

Web giữ challenge/mã nhập trong RAM popup, không browser storage. BFF chỉ tạo phiên Redis/cookie web sau `/api/auth/otp-verify` thành công. `/api/auth/login`, `/register`, `/otp-resend` chỉ trả challenge. Đóng/quay lại popup không xác thực. Giao diện hỗ trợ paste, autocomplete one-time-code, báo sai mã, countdown, gửi lại và bàn phím. Khôi phục phiên còn hạn không yêu cầu OTP lại.

Quên/đổi mật khẩu, đổi email/SĐT, SMS OTP và xác minh danh tính chưa được bổ sung trong phạm vi này.

## Kiểm thử

```bash
npm --prefix apps/api test
npm --prefix apps/api run test:otp
npm --prefix apps/web run build
PW_CHROMIUM=/path/to/chromium npm --prefix apps/web run test:selling:live
```

`test:otp` dùng Redis thật/prefix cô lập và mail stub để kiểm tra TTL, replay, brute force, resend, quota, đồng thời và outage. Runner web dùng PostgreSQL/Redis thật cùng HTTP fixture Resend và R2; không gửi email người dùng hoặc dùng database `.env`. Các test HTTP cũ cũng đi qua bước verify OTP trước khi kiểm tra JWT/cookie/guards.

### hCaptcha before requesting OTP

Registration and login require a fresh `X-HCaptcha-Response` header. The API
verifies it against hCaptcha before processing credentials or sending email;
missing/invalid tokens return 403, verifier outages return 503. OTP verification
and resend retain their existing expiry, attempt limits and recipient limits.
Set `HCAPTCHA_SITEKEY` and `HCAPTCHA_SECRET` in the API and the matching public
`NEXT_PUBLIC_HCAPTCHA_SITEKEY` in the web environment. Restart API and rebuild web
after changes. Never expose the secret through a NEXT_PUBLIC variable.

The supplied official test pair always passes and offers no bot protection.
The API rejects these test keys in production. Use real keys registered for the
web hostname (`CLIENT_ORIGIN`) when deploying.
