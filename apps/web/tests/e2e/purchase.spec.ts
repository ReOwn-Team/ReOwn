import { completeOtp, expect, test, type Page } from "./fixtures";

// Purchase flows restored on top of the real orders API (module C): cash on
// meetup only, other payment methods and shipping are "in development".

async function signInFromDialog(page: Page) {
    const dialog = page.getByRole("dialog");
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog
        .getByLabel("Mật khẩu", { exact: true })
        .fill("reown-test-password-2026");
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
}

async function signIn(page: Page) {
    const trigger = page.getByRole("button", {
        name: "Đăng nhập / Đăng ký",
        exact: true,
    });
    if (!(await trigger.isVisible()))
        await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await trigger.click();
    await signInFromDialog(page);
}

test("checkout from the product page resumes after login and completes with cash", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    await page.goto(`/products/${listing.slug}`);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "Đặt hàng", exact: true }).click();
    await expect(page).toHaveURL(`/checkout?product=${listing.id}`);

    // Only cash is live; other methods and shipping say "in development".
    await main.getByRole("button", { name: /^Trả góp/ }).click();
    await expect(
        page.locator("span", { hasText: "Tính năng này đang phát triển." }),
    ).toBeVisible();
    await main.getByRole("button", { name: /^Giao hàng/ }).click();

    await main
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await signInFromDialog(page);
    await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}\?created=1$/);
    await expect(
        main.getByRole("heading", { name: "Đơn đã được gửi cho người bán." }),
    ).toBeVisible();
    const orderURL = page.url().split("?")[0];
    const orderId = orderURL.split("/").at(-1)!;
    const sent = authApi.requests.find(
        (r) => r.path === "/api/orders" && r.body.productId === listing.id,
    );
    expect(sent?.body).toMatchObject({
        paymentMethod: "cash",
        fulfillmentMethod: "meetup",
        recipientName: "Nguyễn An",
    });

    // The seller confirms and hands over (simulated on the API double).
    const order = authApi.market.orders.get(orderId)!;
    order.status = "handed_over";
    order.confirmedAt = new Date().toISOString();
    await page.goto(orderURL);
    await expect(main.getByText("Đã giao / gặp").first()).toBeVisible();
    await main
        .getByRole("button", { name: "Đã nhận hàng và trả tiền" })
        .click();
    await expect(
        main.getByRole("button", { name: "Đánh giá giao dịch" }),
    ).toBeEnabled();
    await expect(main.getByText("Hoàn tất lúc", { exact: false })).toBeVisible();

    // The sold listing can no longer be ordered.
    await page.goto(`/checkout?product=${listing.id}`);
    await expect(
        main.getByRole("heading", { name: "Không tìm thấy sản phẩm" }),
    ).toBeVisible();
});

test("a second checkout reuses nothing and reports the item as reserved", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    await page.goto(`/checkout?product=${listing.id}`);
    await signIn(page);
    const main = page.getByRole("main");
    await main
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}\?created=1$/);
    expect(authApi.market.orders.size).toBe(1);

    // A fresh checkout attempt for the same item is refused, no duplicate order.
    await page.goto(`/checkout?product=${listing.id}`);
    await main
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await expect(main.getByRole("alert")).toHaveText(
        "Sản phẩm đang có người đặt hoặc đã bán.",
    );
    expect(authApi.market.orders.size).toBe(1);
    await page.goto("/orders");
    await expect(main.locator('a[href^="/orders/"]')).toHaveCount(1);
});

test("completed orders accept exactly one review", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    await page.goto(`/checkout?product=${listing.id}`);
    await signIn(page);
    const main = page.getByRole("main");
    await main
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}\?created=1$/);
    const orderURL = page.url().split("?")[0];
    const order = authApi.market.orders.get(orderURL.split("/").at(-1)!)!;
    order.status = "completed";
    order.completedAt = new Date().toISOString();
    await page.goto(orderURL);
    await main.getByRole("button", { name: "Đánh giá giao dịch" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
        dialog.getByRole("button", { name: "Gửi đánh giá" }),
    ).toBeDisabled();
    await dialog.getByRole("radio", { name: "5 sao", exact: true }).check();
    await dialog
        .getByLabel("Nhận xét của bạn")
        .fill("Đúng mô tả, giao nhận thuận tiện.");
    await dialog.getByRole("button", { name: "Gửi đánh giá" }).click();
    await expect(
        main.getByRole("button", { name: "Đã đánh giá", exact: true }),
    ).toBeDisabled();
    await page.reload();
    await expect(
        main.getByRole("button", { name: "Đã đánh giá", exact: true }),
    ).toBeDisabled();
    expect(authApi.market.reviews).toHaveLength(1);
    expect(authApi.market.reviews[0]).toMatchObject({
        revieweeId: authApi.market.seller.id,
        rating: 5,
    });
});

test("a confirmed order shows when the buyer may confirm receipt without handover", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    await page.goto(`/checkout?product=${listing.id}`);
    await signIn(page);
    const main = page.getByRole("main");
    await main
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}\?created=1$/);
    const orderURL = page.url().split("?")[0];
    const order = authApi.market.orders.get(orderURL.split("/").at(-1)!)!;
    order.status = "confirmed";
    order.confirmedAt = new Date().toISOString();
    await page.goto(orderURL);
    await expect(main.getByTestId("receive-window")).toContainText(
        "bạn có thể tự xác nhận đã nhận từ",
    );
    await expect(
        main.getByRole("button", { name: "Đã nhận hàng và trả tiền" }),
    ).toHaveCount(0);

    // After the wait the buyer can confirm receipt even without the handover.
    order.confirmedAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await page.reload();
    await main
        .getByRole("button", { name: "Đã nhận hàng và trả tiền" })
        .click();
    await expect(
        main.getByRole("button", { name: "Đánh giá giao dịch" }),
    ).toBeVisible();
});

test("blocking a seller hides their listings and stops ordering", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    const otherSeller = authApi.market.seller;
    await page.goto(`/sellers/${otherSeller.id}`);
    const main = page.getByRole("main");
    await expect(
        main.getByRole("heading", { name: otherSeller.displayName }),
    ).toBeVisible();
    await expect(main.getByText("Thành viên từ tháng 3/2025")).toBeVisible();
    await expect(main.getByRole("link", { name: listing.title })).toBeVisible();
    await signIn(page);
    await expect(
        main.getByRole("button", { name: "Báo cáo người dùng" }),
    ).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await main.getByRole("button", { name: "Chặn người dùng" }).click();
    await expect(main.getByRole("button", { name: "Bỏ chặn" })).toBeVisible();
    await expect(main.getByRole("link", { name: listing.title })).toHaveCount(0);
    expect(authApi.market.blocks.has(otherSeller.id)).toBe(true);

    await page.goto(`/products/${listing.slug}`);
    await expect(
        main.getByRole("button", { name: "Bạn đã chặn người bán này" }),
    ).toBeDisabled();
});
