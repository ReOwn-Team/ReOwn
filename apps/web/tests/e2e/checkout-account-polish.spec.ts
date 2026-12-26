import AxeBuilder from "@axe-core/playwright";
import { test, expect, completeOtp, testPassword, testUser } from "./fixtures";

test("checkout and account remain accessible and usable at responsive widths", async ({ page }, info) => {
    test.setTimeout(90000);
    await page.goto("/account");
    await page.getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true }).first().click();
    const dialog = page.locator("dialog.auth-dialog");
    await dialog.getByLabel("Email hoặc số điện thoại").fill(testUser.email!);
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(testPassword);
    await dialog.locator('button[type="submit"]').click();
    await completeOtp(page);
    for (const route of ["/account", "/checkout?product=laptop"]) {
        await page.goto(route);
        await expect(page.locator("main :is(h1,h2)").first()).toBeVisible();
        for (const theme of ["light", "dark"]) {
            await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
            for (const width of info.project.name === "mobile" ? [320, 390] : [768, 1024, 1440]) {
                await page.setViewportSize({ width, height: 900 });
                await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
                const result = await new AxeBuilder({ page }).include("main").analyze();
                expect(result.violations, `${route} ${theme} ${width}`).toEqual([]);
                await page.screenshot({ path: info.outputPath(`${route.startsWith("/account") ? "account" : "checkout"}-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
            }
        }
    }
});
