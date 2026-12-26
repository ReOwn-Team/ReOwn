import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "./fixtures";

test("browse and product retain readable layouts and controls", async ({ page }, info) => {
    test.setTimeout(90000);
    for (const route of ["/browse", "/products/laptop"]) {
        await page.goto(route);
        await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
        for (const theme of ["light", "dark"]) {
            await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
            for (const width of info.project.name === "mobile" ? [320, 390] : [768, 1024, 1440]) {
                await page.setViewportSize({ width, height: 900 });
                await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
                const result = await new AxeBuilder({ page }).include("main").analyze();
                expect(result.violations, `${route} ${theme} ${width}`).toEqual([]);
                await page.screenshot({ path: info.outputPath(`${route === "/browse" ? "browse" : "product"}-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
            }
        }
    }
});
