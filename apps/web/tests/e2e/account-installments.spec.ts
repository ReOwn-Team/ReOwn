import {
    completeOtp,
    expect,
    test,
    testPassword,
    testUser,
    type Page,
} from "./fixtures";

async function signIn(page: Page) {
    await page.goto("/account");
    await page
        .getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true })
        .click();
    const dialog = page.locator("dialog.auth-dialog");
    await dialog.getByLabel("Email hoặc số điện thoại").fill(testUser.email!);
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(testPassword);
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
}

async function expectNoHorizontalOverflow(page: Page) {
    expect(
        await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
    ).toBe(true);
}

test("installments require authentication", async ({ page }) => {
    await page.goto("/account?tab=installments");
    await expect(page.getByRole("heading", { name: /Đăng nhập để quản lý tài khoản/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /RO-DEMO-/ })).toHaveCount(0);
    await page.getByRole("main").getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await expect(page.locator("dialog.auth-dialog")).toBeVisible();
});

test("navigation selects installments and the tab says installments are in development", async ({ page }, info) => {
    await signIn(page);
    const mobile = info.project.name === "mobile";
    const menu = page.locator(mobile ? ".account-mobile-menu" : ".account-sidebar");
    if (mobile) await menu.locator("summary").click();
    const link = menu.getByRole("navigation", { name: "Quản lý tài khoản" })
        .locator('a[href="/account?tab=installments"]');
    await expect(link).toBeVisible();
    const label = (await link.innerText()).trim();
    expect(label).toMatch(/trả góp|trả sau|chia kỳ|chia theo tháng/i);
    await link.click();
    await expect(page).toHaveURL(/\/account\?tab=installments$/);
    if (mobile) {
        await expect(menu).not.toHaveAttribute("open");
        await expect(menu.locator("summary")).toContainText(label);
        await menu.locator("summary").click();
    }
    await expect(link).toHaveAttribute("aria-current", "page");
    if (mobile) await menu.locator("summary").click();

    const content = page.locator(".account-workspace-content").last();
    await expect(content).toContainText(/đang phát triển/i);
    await expectNoHorizontalOverflow(page);
    await expectNoHorizontalOverflow(page);
    await page.reload();
    await expect(content).toContainText(/đang phát triển/i);
    await expectNoHorizontalOverflow(page);
});
