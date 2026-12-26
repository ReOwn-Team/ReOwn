import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test("home stays readable and accessible in light and dark themes", async ({ page }, info) => {
    test.setTimeout(90000);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const theme of ["light", "dark"]) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        for (const width of info.project.name === "mobile" ? [320, 390] : [768, 1024, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
            const sections = page.locator(".home-marketplace-section");
            await expect(sections.first()).toHaveCSS("border-top-width", "0px");
            await expect(sections.first()).toHaveCSS("padding-left", "0px");
            const issues = await new AxeBuilder({ page }).include("main").analyze();
            expect(issues.violations, `${theme} ${width}px`).toEqual([]);
            await page.screenshot({ path: info.outputPath(`${theme}-${width}.png`), fullPage: true, animations: "disabled" });
        }
    }
});
