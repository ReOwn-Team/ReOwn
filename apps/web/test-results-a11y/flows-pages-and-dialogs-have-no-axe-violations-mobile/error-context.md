# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: flows.spec.ts >> pages and dialogs have no axe violations
- Location: tests\e2e\flows.spec.ts:373:1

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  -   1
+ Received  + 108

- Array []
+ Array [
+   Object {
+     "issues": Array [
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">350.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.500.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.800.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">95.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">290.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">350.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.500.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.800.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">95.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">290.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">95.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">290.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">350.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+     ],
+     "path": "/",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">350.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.500.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.800.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">95.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">290.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+     ],
+     "path": "/browse",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">350.000₫</strong>",
+     ],
+     "path": "/products/laptop",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <button class=\"button primary\" type=\"submit\">Gửi duyệt</button>",
+       "color-contrast: <strong class=\"product-price\">0₫</strong>",
+     ],
+     "path": "/sell",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">450.000₫</strong>",
+       "color-contrast: <strong class=\"product-price\">180.000₫</strong>",
+     ],
+     "path": "/saved",
+   },
+   Object {
+     "issues": Array [
+       "page-has-heading-one: <html lang=\"vi\" data-theme=\"light\">",
+     ],
+     "path": "/orders",
+   },
+   Object {
+     "issues": Array [
+       "page-has-heading-one: <html lang=\"vi\" data-theme=\"light\">",
+     ],
+     "path": "/listings",
+   },
+   Object {
+     "issues": Array [
+       "page-has-heading-one: <html lang=\"vi\" data-theme=\"light\">",
+     ],
+     "path": "/sales",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <input id=\"profile-email\" readonly=\"\" aria-describedby=\"profile-contact-hint\" type=\"email\" value=\"nguyenan@example.com\">",
+       "color-contrast: <input id=\"profile-phone\" readonly=\"\" aria-describedby=\"profile-contact-hint\" type=\"tel\" value=\"+84901234567\">",
+       "color-contrast: <button class=\"button primary\">Lưu thay đổi</button>",
+       "definition-list: <dl class=\"profile-overview\">",
+       "dlitem: <dt>Xác nhận email</dt>",
+       "dlitem: <dd>Đã xác nhận</dd>",
+       "dlitem: <dt>Xác nhận SĐT</dt>",
+       "dlitem: <dd>Chưa xác nhận</dd>",
+       "dlitem: <dt>Xác thực danh tính</dt>",
+       "dlitem: <dd>Chưa xác thực</dd>",
+       "page-has-heading-one: <html lang=\"vi\" data-theme=\"light\">",
+     ],
+     "path": "/account",
+   },
+   Object {
+     "issues": Array [
+       "color-contrast: <strong class=\"product-price\">1.000.000₫</strong>",
+     ],
+     "path": "/sellers/Minh%20Anh",
+   },
+ ]
```

# Page snapshot

```yaml
- generic [ref=f13e1]:
  - link "Chuyển đến nội dung" [ref=f13e2] [cursor=pointer]:
    - /url: "#noi-dung"
  - banner [ref=f13e3]:
    - generic [ref=f13e4]:
      - button "Mở menu điều hướng" [ref=f13e5] [cursor=pointer]
      - link "ReOwn, trang chủ" [ref=f13e7] [cursor=pointer]:
        - /url: /
        - img "ReOwn" [ref=f13e9]
    - navigation "Danh mục và thông tin ReOwn" [ref=f13e11]:
      - generic [ref=f13e13]:
        - link "Đội Ngũ ReOwn" [ref=f13e14] [cursor=pointer]:
          - /url: /team
        - link "Liên hệ hợp tác" [ref=f13e18] [cursor=pointer]:
          - /url: /help?topic=partnership
  - main [ref=f13e22]:
    - generic [ref=f13e23]:
      - group [ref=f13e24]:
        - generic "Menu tài khoản Tài khoản" [ref=f13e25] [cursor=pointer]:
          - generic [ref=f13e27]:
            - generic [ref=f13e28]: Menu tài khoản
            - strong [ref=f13e29]: Tài khoản
      - generic [ref=f13e33]:
        - generic [ref=f13e36]:
          - generic [ref=f13e37]:
            - generic [aria-hidden] [ref=f13e38]: NA
            - generic [ref=f13e39]:
              - paragraph [ref=f13e40]: Hồ sơ của bạn
              - heading "Nguyễn An" [level=2] [ref=f13e41]
              - generic [ref=f13e42]:
                - generic [ref=f13e43]: Mua và bán
                - generic [ref=f13e44]: Đang hoạt động
          - generic [ref=f13e45]:
            - generic [ref=f13e46]:
              - generic [ref=f13e47]:
                - heading "Thông tin cá nhân" [level=2] [ref=f13e48]
                - paragraph [ref=f13e49]: Quản lý thông tin hiển thị trên tài khoản của bạn.
              - generic [ref=f13e50]:
                - generic [ref=f13e51]:
                  - generic [ref=f13e52]: Tên hiển thị
                  - textbox "Tên hiển thị" [required] [ref=f13e53]: Nguyễn An
                - generic [ref=f13e54]:
                  - generic [ref=f13e55]: Email
                  - textbox "Email" [ref=f13e56]: nguyenan@example.com
                - generic [ref=f13e57]:
                  - generic [ref=f13e58]: Số điện thoại đăng nhập
                  - textbox "Số điện thoại đăng nhập" [ref=f13e59]: "+84901234567"
              - paragraph [ref=f13e60]: Email và số điện thoại đăng nhập hiện chưa thể thay đổi.
              - button "Lưu thay đổi" [ref=f13e62] [cursor=pointer]
            - region "Xác thực tài khoản" [ref=f13e63]:
              - generic [ref=f13e64]:
                - heading "Xác thực tài khoản" [level=2] [ref=f13e65]
                - paragraph [ref=f13e66]: Thông tin xác nhận của bạn trên ReOwn.
              - generic [ref=f13e67]:
                - generic [ref=f13e72]:
                  - term [ref=f13e73]: Xác nhận email
                  - definition [ref=f13e74]: Đã xác nhận
                - generic [ref=f13e78]:
                  - term [ref=f13e79]: Xác nhận SĐT
                  - definition [ref=f13e80]: Chưa xác nhận
                - generic [ref=f13e85]:
                  - term [ref=f13e86]: Xác thực danh tính
                  - definition [ref=f13e87]: Chưa xác thực
                  - button "Xác thực bằng thẻ sinh viên" [ref=f13e88] [cursor=pointer]
        - dialog "Xác thực sinh viên" [ref=f13e92]:
          - generic [ref=f13e93]:
            - button "Đóng" [active] [ref=f13e94] [cursor=pointer]
            - generic [ref=f13e98]:
              - generic [ref=f13e99]:
                - heading "Xác thực sinh viên" [level=2] [ref=f13e100]
                - paragraph [ref=f13e101]: Dùng thẻ sinh viên Đại học Công Thương TP.HCM để người mua và người bán yên tâm hơn khi giao dịch.
              - list "Các bước" [ref=f13e102]:
                - listitem [ref=f13e103]:
                  - generic [aria-hidden] [ref=f13e104]: "1"
                  - text: Đồng ý
                - listitem [ref=f13e105]:
                  - generic [aria-hidden] [ref=f13e106]: "2"
                  - text: Thẻ sinh viên
                - listitem [ref=f13e107]:
                  - generic [aria-hidden] [ref=f13e108]: "3"
                  - text: Chân dung
                - listitem [ref=f13e109]:
                  - generic [aria-hidden] [ref=f13e110]: "4"
                  - text: Gửi
              - generic [ref=f13e111]:
                - list [ref=f13e112]:
                  - listitem [ref=f13e113]:
                    - generic [ref=f13e117]:
                      - strong [ref=f13e118]: Xác minh danh tính.
                      - text: Ảnh mặt trước thẻ và ảnh chân dung dùng để đối chiếu khuôn mặt và đọc thông tin trên thẻ, gồm MSSV, họ tên.
                  - listitem [ref=f13e119]:
                    - generic [ref=f13e123]:
                      - strong [ref=f13e124]: Xử lý trong hệ thống ReOwn.
                      - text: Ảnh được xử lý trên máy chủ ReOwn, mã hoá khi lưu; chỉ quản trị viên được ủy quyền xem để xác minh, xử lý tranh chấp và nghĩa vụ thanh toán.
                  - listitem [ref=f13e125]:
                    - generic [ref=f13e129]:
                      - strong [ref=f13e130]: Lưu giữ sau xác thực.
                      - text: Với hồ sơ được duyệt, ReOwn lưu mã hoá ảnh thẻ, ảnh chân dung, MSSV và họ tên để phục vụ xác minh danh tính, tranh chấp và nghĩa vụ thanh toán. Hồ sơ chưa được duyệt quá 14 ngày được đưa vào diện xoá. Bạn có thể rút hồ sơ khi đang chờ duyệt.
                - generic [ref=f13e131] [cursor=pointer]:
                  - checkbox "Tôi đồng ý để ReOwn xử lý và lưu mã hoá ảnh thẻ sinh viên, ảnh chân dung, dữ liệu khuôn mặt, MSSV và họ tên cho mục đích xác minh danh tính, xử lý tranh chấp và nghĩa vụ thanh toán như mô tả ở trên." [ref=f13e132]
                  - generic [ref=f13e133]: Tôi đồng ý để ReOwn xử lý và lưu mã hoá ảnh thẻ sinh viên, ảnh chân dung, dữ liệu khuôn mặt, MSSV và họ tên cho mục đích xác minh danh tính, xử lý tranh chấp và nghĩa vụ thanh toán như mô tả ở trên.
                - button "Tiếp tục" [disabled] [ref=f13e134]
  - contentinfo [ref=f13e135]:
    - generic [ref=f13e136]:
      - generic [ref=f13e137]:
        - generic [ref=f13e138]:
          - img "ReOwn" [ref=f13e139]
          - paragraph [ref=f13e140]: Nơi sinh viên tìm đồ vừa túi tiềnvà trao lại những món còn giá trị.
        - generic [ref=f13e142]:
          - heading "Khám phá" [level=2] [ref=f13e143]
          - list [ref=f13e144]:
            - listitem [ref=f13e145]:
              - link "Sản phẩm mới đăng" [ref=f13e146] [cursor=pointer]:
                - /url: /browse?sort=new
            - listitem [ref=f13e147]:
              - link "Tìm theo ngân sách" [ref=f13e148] [cursor=pointer]:
                - /url: /browse?budget=500000
            - listitem [ref=f13e149]:
              - link "Bộ sưu tập cho bạn" [ref=f13e150] [cursor=pointer]:
                - /url: /#collections-heading
        - generic [ref=f13e151]:
          - heading "Mua bán cùng ReOwn" [level=2] [ref=f13e152]
          - list [ref=f13e153]:
            - listitem [ref=f13e154]:
              - link "Hướng dẫn mua hàng" [ref=f13e155] [cursor=pointer]:
                - /url: /help?topic=buy
            - listitem [ref=f13e156]:
              - link "Hướng dẫn đăng bán" [ref=f13e157] [cursor=pointer]:
                - /url: /help?topic=sell
            - listitem [ref=f13e158]:
              - link "Trả sau 3 kỳ" [ref=f13e159] [cursor=pointer]:
                - /url: /help?topic=installments
            - listitem [ref=f13e160]:
              - link "An toàn giao dịch" [ref=f13e161] [cursor=pointer]:
                - /url: /help?topic=safety
        - generic [ref=f13e162]:
          - heading "Hỗ trợ" [level=2] [ref=f13e163]
          - list [ref=f13e164]:
            - listitem [ref=f13e165]:
              - link "Trung tâm trợ giúp" [ref=f13e166] [cursor=pointer]:
                - /url: /help
            - listitem [ref=f13e167]:
              - link "Báo cáo vi phạm" [ref=f13e168] [cursor=pointer]:
                - /url: /help?topic=report
            - listitem [ref=f13e169]:
              - link "Liên hệ hỗ trợ" [ref=f13e170] [cursor=pointer]:
                - /url: /help?topic=contact
      - generic [ref=f13e171]:
        - generic [ref=f13e172]: © 2026 ReOwn. Đồ cũ, giá trị mới.
        - generic [ref=f13e173]:
          - link "Điều khoản sử dụng" [ref=f13e174] [cursor=pointer]:
            - /url: /help?topic=terms
          - link "Chính sách bảo mật" [ref=f13e175] [cursor=pointer]:
            - /url: /help?topic=privacy
  - navigation "Điều hướng mobile":
    - generic [ref=f13e176]:
      - link "Khám phá" [ref=f13e178] [cursor=pointer]:
        - /url: /browse
      - link "Đăng bán" [ref=f13e183] [cursor=pointer]:
        - /url: /sell
      - link "Tài khoản Nguyễn An" [ref=f13e187] [cursor=pointer]:
        - /url: /account
        - generic [ref=f13e191]: Tài khoản
    - button "Mở tìm kiếm" [ref=f13e192] [cursor=pointer]
  - status [ref=f13e196]
  - alert [ref=f13e197]
```

# Test source

```ts
  316 | test("completed orders accept exactly one review", async ({ page }) => {
  317 |     await page.goto("/orders");
  318 |     await login(page);
  319 |     await page
  320 |         .getByRole("button", { name: "Đánh giá giao dịch", exact: true })
  321 |         .click();
  322 |     const dialog = page.getByRole("dialog");
  323 |     await expect(
  324 |         dialog.getByRole("button", { name: "Gửi đánh giá" }),
  325 |     ).toBeDisabled();
  326 |     await dialog.getByRole("radio", { name: "5 sao", exact: true }).check();
  327 |     await dialog
  328 |         .getByLabel("Nhận xét của bạn")
  329 |         .fill("Đúng mô tả, giao nhận thuận tiện.");
  330 |     await dialog.getByRole("button", { name: "Gửi đánh giá" }).click();
  331 |     await expect(
  332 |         page.getByRole("button", { name: "Đã đánh giá", exact: true }),
  333 |     ).toBeDisabled();
  334 |     await page.reload();
  335 |     await expect(
  336 |         page.getByRole("button", { name: "Đã đánh giá", exact: true }),
  337 |     ).toBeDisabled();
  338 | });
  339 | 
  340 | test("account navigation, recipient validation work", async ({
  341 |     page,
  342 | }) => {
  343 |     await page.goto("/account");
  344 |     await login(page);
  345 |     await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
  346 |     const mobileMenu = page.locator(".account-mobile-menu > summary");
  347 |     if (await mobileMenu.isVisible()) await mobileMenu.click();
  348 |     await page
  349 |         .getByRole("navigation", { name: "Quản lý tài khoản" })
  350 |         .getByRole("link", { name: "Địa chỉ nhận hàng" })
  351 |         .click();
  352 |     await page
  353 |         .getByRole("button", { name: "Thêm địa chỉ", exact: true })
  354 |         .click();
  355 |     const dialog = page.getByRole("dialog");
  356 |     await dialog.getByRole("button", { name: "Lưu người nhận" }).click();
  357 |     await expect(dialog.getByRole("alert")).toHaveCount(3);
  358 |     await dialog.getByLabel("Họ và tên người nhận").fill("Nguyễn An");
  359 |     await dialog
  360 |         .getByLabel("Số điện thoại", { exact: true })
  361 |         .fill("0901234567");
  362 |     await dialog
  363 |         .getByLabel("Địa chỉ chi tiết")
  364 |         .fill("123 Nguyễn Văn Bảo, TP. Hồ Chí Minh");
  365 |     await dialog.getByRole("button", { name: "Lưu người nhận" }).click();
  366 |     await page.goto("/account");
  367 |     await page.reload();
  368 |     await expect(
  369 |         accountEntry(page),
  370 |     ).toBeVisible();
  371 | });
  372 | 
  373 | test("pages and dialogs have no axe violations", async ({ page }) => {
  374 |     test.setTimeout(60000);
  375 |     const violations: Array<{ path: string; issues: string[] }> = [];
  376 |     await page.goto("/");
  377 |     await login(page);
  378 |     for (const path of [
  379 |         "/",
  380 |         "/browse",
  381 |         "/products/laptop",
  382 |         "/sell",
  383 |         "/saved",
  384 |         "/checkout?product=camera",
  385 |         "/orders",
  386 |         "/orders/RO-DEMO-001",
  387 |         "/listings",
  388 |         "/sales",
  389 |         "/account",
  390 |         "/sellers/Minh%20Anh",
  391 |     ]) {
  392 |         await page.goto(path);
  393 |         await expect(page.getByRole("main")).toBeVisible();
  394 |         await expect(
  395 |             page.getByRole("main").locator("[aria-busy=true]"),
  396 |         ).toHaveCount(0);
  397 |         const result = await new AxeBuilder({ page }).analyze();
  398 |         if (result.violations.length)
  399 |             violations.push({
  400 |                 path,
  401 |                 issues: result.violations.flatMap((issue) =>
  402 |                     issue.nodes.map((node) => `${issue.id}: ${node.html}`),
  403 |                 ),
  404 |             });
  405 |     }
  406 |     await page.goto("/account?tab=kyc");
  407 |     await expect(page.getByRole("dialog")).toBeVisible();
  408 |     const modalResult = await new AxeBuilder({ page }).analyze();
  409 |     if (modalResult.violations.length)
  410 |         violations.push({
  411 |             path: "verification dialog",
  412 |             issues: modalResult.violations.flatMap((issue) =>
  413 |                 issue.nodes.map((node) => `${issue.id}: ${node.html}`),
  414 |             ),
  415 |         });
> 416 |     expect(violations).toEqual([]);
      |                        ^ Error: expect(received).toEqual(expected) // deep equality
  417 | });
  418 | 
  419 | test("installment schedules preserve VND totals for every supported term", async ({
  420 |     page,
  421 | }) => {
  422 |     await page.goto("/products/laptop");
  423 |     const main = page.getByRole("main");
  424 |     await expect(
  425 |         main.getByRole("radio", { name: /Chia theo tháng/ }),
  426 |     ).toHaveCount(0);
  427 |     await main.getByRole("button", { name: "Đặt hàng", exact: true }).click();
  428 |     await expect(page).toHaveURL(/\/checkout\?product=laptop$/);
  429 |     await main.getByRole("radio", { name: /Gặp trực tiếp/ }).check();
  430 |     await main.getByLabel(/Chia theo tháng/).check();
  431 |     const schedule = main.locator(".payment-schedule");
  432 |     for (const months of [3, 6, 9, 12]) {
  433 |         await main
  434 |             .getByRole("button", { name: `${months} tháng`, exact: true })
  435 |             .click();
  436 |         const amounts = await schedule
  437 |             .locator("ol li strong")
  438 |             .allTextContents();
  439 |         expect(amounts).toHaveLength(months);
  440 |         const values = amounts.map((text) => Number(text.replace(/\D/g, "")));
  441 |         expect(values.reduce((sum, value) => sum + value, 0)).toBe(1000000);
  442 |         expect(values.every(Number.isSafeInteger)).toBe(true);
  443 |     }
  444 | });
  445 | 
```