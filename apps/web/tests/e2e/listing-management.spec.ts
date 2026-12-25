import { completeOtp, expect, test, testPassword, testUser } from "./fixtures";
import type { Page } from "./fixtures";

async function login(page: Page) {
    const trigger = page.getByRole("button", {
        name: "Đăng nhập / Đăng ký",
        exact: true,
    });
    if (!(await trigger.isVisible()))
        await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email hoặc số điện thoại").fill("nguyenan@example.com");
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(testPassword);
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
    await expect(dialog).toHaveCount(0);
}

test("seller bumps (with cooldown) and edits the price of a visible listing", async ({
    page,
    authApi,
}) => {
    const title = `Máy ảnh cũ ${Date.now().toString(36)}`;
    const listing = authApi.seedListing({
        title,
        price: 2_000_000,
        seller: { id: testUser.id, displayName: testUser.displayName },
    });
    await page.goto("/account");
    await login(page);
    await page.goto("/listings");
    const card = page.locator(`#listing-${listing.id}`);
    await expect(card.getByText("12 lượt xem")).toBeVisible();
    await expect(card.getByText("3 lượt lưu")).toBeVisible();

    await card.getByRole("button", { name: "Đẩy tin", exact: true }).click();
    await expect(card.getByRole("button", { name: "Đẩy tin", exact: true })).toBeDisabled();
    await expect(card.getByText(/Có thể đẩy tin lại sau/)).toBeVisible();

    await card.getByRole("button", { name: "Sửa giá", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Giá mới (₫)").fill("2000000");
    await dialog.getByRole("button", { name: "Lưu giá mới" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByLabel("Giá mới (₫)").fill("1500000");
    await dialog.getByRole("button", { name: "Lưu giá mới" }).click();
    await expect(dialog).toHaveCount(0);
    expect(authApi.market.products.get(listing.id)!.price).toBe(1_500_000);
    await expect(card).toContainText("1.500.000");
});

test("an expired hidden listing can be renewed and a locked listing says why", async ({
    page,
    authApi,
}) => {
    const seller = { id: testUser.id, displayName: testUser.displayName };
    const expired = authApi.seedListing({ title: "Đèn bàn hết hạn", status: "hidden", seller });
    authApi.market.expiresAt.set(expired.id, new Date(Date.now() - 86_400_000).toISOString());
    const locked = authApi.seedListing({ title: "Ghế đang bị khóa", seller });
    authApi.market.locked.add(locked.id);
    await page.goto("/account");
    await login(page);
    await page.goto("/listings");

    const lockedCard = page.locator(`#listing-${locked.id}`);
    await lockedCard.getByRole("button", { name: "Sửa giá", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Giá mới (₫)").fill("1234000");
    await dialog.getByRole("button", { name: "Lưu giá mới" }).click();
    await expect(dialog.getByRole("alert")).toContainText("quản trị viên khóa");
    await dialog.getByRole("button", { name: "Hủy", exact: true }).click();

    const card = page.locator(`#listing-${expired.id}`);
    await expect(card.getByText("Tin đã hết hạn hiển thị", { exact: false })).toBeVisible();
    await card.getByRole("button", { name: "Gia hạn và hiện lại" }).click();
    await expect(card.getByRole("button", { name: "Đẩy tin", exact: true })).toBeVisible();
    expect(authApi.market.products.get(expired.id)!.status).toBe("published");
});

test("a saved search can be created from browse, toggled and deleted", async ({
    page,
    authApi,
}) => {
    await page.goto("/account");
    await login(page);
    await page.goto("/browse?q=laptop&category=Laptop");
    // Saving lives in the filter drawer; retry the opener until hydration is done.
    const save = page.getByRole("button", { name: "Lưu tìm kiếm này" });
    await expect(async () => {
        if (!(await save.isVisible()))
            await page.locator(".mobile-filter-trigger").first().click();
        await expect(save).toBeVisible({ timeout: 2000 });
    }).toPass();
    await save.click();
    await expect.poll(() => authApi.market.savedSearches.length).toBe(1);
    expect(authApi.market.savedSearches[0].filters).toMatchObject({
        q: "laptop",
        category: ["Laptop"],
    });
    await page.goto("/saved");
    const panel = page.getByRole("region", { name: "Tìm kiếm đã lưu" });
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: "Đang báo tin mới" }).click();
    await expect(panel.getByRole("button", { name: "Bật báo tin mới" })).toBeVisible();
    await panel.getByRole("button", { name: /^Xóa tìm kiếm/ }).click();
    await expect(panel).toHaveCount(0);
    expect(authApi.market.savedSearches).toHaveLength(0);
});
