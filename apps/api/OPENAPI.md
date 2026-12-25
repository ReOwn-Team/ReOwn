# Contract OpenAPI cho frontend

Backend xuất một contract dùng chung cho Swagger và TypeScript của frontend. Không viết lại request DTO bằng tay: schema request được sinh từ chính Zod schema dùng để validate HTTP.

## Xem và sinh tài liệu

Khi API đang chạy, mặc định tại port 3000:

| URL                                       | Nội dung     |
| ----------------------------------------- | ------------ |
| `http://localhost:3000/docs`              | Swagger UI   |
| `http://localhost:3000/docs/openapi.json` | OpenAPI JSON |
| `http://localhost:3000/docs/openapi.yaml` | OpenAPI YAML |

API có tiền tố `/api/v1`. Contract mô tả đầy đủ bảy operation hiện tại, request/response, validation errors, mã lỗi HTTP, Bearer JWT, refresh cookie, header CSRF và `Set-Cookie`. Swagger không lưu authorization lâu dài trong browser storage.

Chạy trong `apps/api` sau khi đã cài dependencies và generate Prisma Client:

```bash
npm run openapi:generate
npm run openapi:check
```

- `openapi:generate`: build backend, xuất `apps/api/openapi.json`, sinh `shared/api/schema.d.ts`.
- `openapi:check`: báo lỗi nếu JSON hoặc TypeScript types đã cũ; không tự ghi đè artifact. Dùng lệnh này trong CI.
- `shared/api/index.ts`: export type-only các kiểu tiện dùng như `AuthResponse`, `UserProfile`, `RegisterUserRequest`, `LoginUserRequest`, `UpdateUserRequest`, cùng `paths`/`operations`.

Export dùng module graph thật và chung hàm tạo document với Swagger runtime, nhưng stub các provider phụ thuộc database/secret. Không mở port, không kết nối PostgreSQL và không cần `JWT_SECRET` để xuất contract. Prisma Client vẫn phải được generate trước khi build, như backend thông thường.

Khi thay đổi API, chạy lại generate và đưa **cả `openapi.json` lẫn `shared/api/schema.d.ts`** vào cùng thay đổi. Không sửa hai file generated bằng tay. Operation ID ổn định: `usersRegister`, `usersLogin`, `usersGetMe`, `usersUpdateMe`, `authRefresh`, `authLogout`, `healthCheck`.

## Dùng types trong Next.js

Frontend Next.js hiện nằm tại `apps/web`; alias dưới đây đã được cấu hình trong `apps/web/tsconfig.json`, cùng browser client typed tại `apps/web/src/lib/api/client.ts`. Prototype Vite cũ được lưu tại `drafts/web-v1`. Khi tạo thêm app khác trong `apps/<tên-app>`, có thể dùng cùng alias, giữ nguyên các alias khác:

```json
{
    "compilerOptions": {
        "paths": {
            "@reown/api-contract": ["../../shared/api/index.ts"]
        }
    }
}
```

Điều chỉnh đường dẫn nếu đặt app ở vị trí khác. Đây là import type-only, không kéo Prisma hay backend runtime vào browser bundle.

Ví dụ hàm gọi API từ phía browser:

```ts
import type { AuthResponse, LoginUserRequest } from "@reown/api-contract";

export async function login(input: LoginUserRequest): Promise<AuthResponse> {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
    const response = await fetch(`${apiUrl}/api/v1/users/login`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
            "Content-Type": "application/json",
            "X-ReOwn-Client": "web",
        },
        body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error(`Login failed: ${response.status}`);
    return response.json();
}
```

`LoginUserRequest` nhận `{ identifier, password }` (email/SĐT) hoặc các alias cũ `{ email, password }` / `{ phone, password }`. Chỉ gửi một kiểu định danh. Generated TypeScript types hỗ trợ compile-time, không thay thế validation runtime của backend. Trim/lowercase vẫn thực hiện theo mô tả schema.

Nếu backend chạy port 3000, hãy chạy Next.js ở port khác, ví dụ 3001, và đặt `CLIENT_ORIGIN=http://localhost:3001` ở backend, `NEXT_PUBLIC_API_URL=http://localhost:3000` ở frontend. Origin phải khớp chính xác; browser tự đặt header Origin, không override trong JavaScript.

Giữ access token trong RAM; browser quản lý refresh cookie HttpOnly. Refresh/logout dùng `credentials: 'include'` và `X-ReOwn-Client: web`. Serialize refresh, kể cả giữa các tab. Không lưu token dài hạn trong localStorage và không retry refresh mù sau lỗi mạng. Chi tiết tại [USERS.md](USERS.md).

Ví dụ trên là client-side. Server Actions/Route Handlers không tự chuyển tiếp cookie hay `Set-Cookie` giữa browser và backend; nếu dùng BFF/proxy phải thiết kế chuyển tiếp cookie an toàn, không serialize token vào page props hay cache response xác thực.

## Nguồn contract và kiểm thử

| File/thư mục                     | Vai trò                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `src/dtos/user.dto.ts`           | Zod schema đầu vào, nguồn validation và OpenAPI                                    |
| `src/openapi/schemas.ts`         | Registry Zod request/response/error; response types được kiểm tra với kiểu backend |
| `src/openapi/decorators.ts`      | Metadata dùng chung cho body, response, cookie và CSRF                             |
| `src/openapi/document.ts`        | Hàm tạo document dùng chung cho runtime/export                                     |
| `scripts/export-openapi.cjs`     | Xuất/kiểm tra JSON ổn định, không cần server/database                              |
| `tests/contract/openapi.spec.ts` | So khớp artifact, metadata, schema và HTTP response thực tế                        |

Toàn bộ test backend nằm trong `tests/`, không đặt cùng production source:

```text
tests/
├── unit/           # Provider, service, controller unit test
├── http/           # Controller/module qua HTTP
├── integration/    # PostgreSQL thật trong cluster tạm
└── contract/       # OpenAPI drift, schema và response
```

```bash
npm test
npm run test:db
npm run openapi:check
```

`npm test` dùng `jest.config.cjs` và `tsconfig.test.json`, không cần database thật. `test:db` chạy riêng integration runner trong `tests/integration/`; cần PostgreSQL binaries và tự dọn cluster tạm. Build backend chỉ lấy `src/`, không compile/copy test vào output production.

Swagger vẫn tuân thủ CSRF. Khi Swagger được mở ở origin backend khác `CLIENT_ORIGIN`, cookie mutations sẽ bị từ chối; không tắt bảo vệ CSRF chỉ để dùng Try it out. Bearer endpoint `/users/me` có thể thử bằng nút Authorize với access token hợp lệ.
