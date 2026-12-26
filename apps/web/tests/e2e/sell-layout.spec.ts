import { completeOtp, expect, test, testPassword, testUser } from "./fixtures";

test("listing editor keeps draft, photo preview and privacy details", async ({ page }, info) => {
    await page.goto("/sell");
    await page.getByRole("main").getByRole("button", { name: "Đăng nhập", exact: true }).click();
    const dialog = page.locator("dialog.auth-dialog");
    await dialog.getByLabel("Email hoặc số điện thoại").fill(testUser.email!);
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(testPassword);
    await dialog.locator('button[type="submit"]').click();
    await completeOtp(page);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Đăng bán sản phẩm" })).toBeVisible();
    await expect(main.getByText(/nhà cung cấp có thể lưu hoặc dùng/i)).toBeVisible();
    await page.screenshot({ path: info.outputPath("sell.png"), fullPage: true, animations: "disabled" });
    await main.getByLabel("Tên sản phẩm", { exact: true }).fill("Bàn học gấp gọn");
    await main.getByLabel("Giá bán (đ)").fill("250000");
    await main.getByLabel("Ảnh sản phẩm", { exact: true }).setInputFiles("public/figma/chair.png");
    await expect(main.getByAltText("Ảnh sản phẩm 1")).toBeVisible();
    await expect(main.locator(".sell-preview")).toContainText("Bàn học gấp gọn");
    await expect(main.locator(".sell-preview")).toContainText("250.000₫");
    const viewport = page.viewportSize()!;
    for (const width of [320, 360, 390, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const photo = main.locator(".sell-photo").first();
        await expect(photo).toBeVisible();
        expect(await photo.evaluate((tile) => {
            const bounds = tile.getBoundingClientRect();
            return [...tile.querySelectorAll("button")].every((button) => {
                const rect = button.getBoundingClientRect();
                return rect.left >= bounds.left && rect.right <= bounds.right && rect.width >= 44;
            });
        }), `photo controls at ${width}px`).toBe(true);
    }
    await page.setViewportSize(viewport);
    await main.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(page.getByRole("status")).toContainText("Đã lưu bản nháp");
    await page.reload();
    await expect(main.getByLabel("Tên sản phẩm", { exact: true })).toHaveValue("Bàn học gấp gọn");
    await expect(main.getByAltText("Ảnh sản phẩm 1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
