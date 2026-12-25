import { completeOtp } from "./fixtures";
import { expect, test } from "./fixtures";

test("all screens fit the responsive matrix and local assets render", async ({
    page,
    authApi,
}, info) => {
    test.setTimeout(150000);
    const listing = authApi.seedListing();
    await page.goto("/");
    await page
        .getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true })
        .click();
    const dialog = page.getByRole("dialog");
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog
        .getByLabel("Mật khẩu", { exact: true })
        .fill("reown-test-password-2026");
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
    const widths =
        info.project.name === "desktop" ? [768, 1024, 1440] : [320, 390];
    const routes = [
        "/",
        "/browse",
        `/products/${listing.slug}`,
        `/checkout?product=${listing.id}`,
        "/orders",
        "/sell",
        "/listings",
        "/sales",
        "/account",
        "/saved",
        `/sellers/${authApi.market.seller.id}`,
    ];
    const accountListRoutes = new Set([
        "/account",
        "/orders",
        "/listings",
        "/sales",
    ]);
    for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const route of routes) {
            await page.goto(route);
            const main = page.getByRole("main");
            if (accountListRoutes.has(route))
                await expect(main.locator("h1:not(.sr-only)")).toHaveCount(0);
            else
                await expect(
                    main.getByRole("heading", { level: 1 }),
                ).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            expect(
                await page.evaluate(
                    () =>
                        document.documentElement.scrollWidth -
                        document.documentElement.clientWidth,
                ),
                `${route} at ${width}px`,
            ).toBeLessThanOrEqual(0);
            // Full-page checks deliberately load images beyond the lazy-load threshold.
            await page.locator("main img").evaluateAll((images) =>
                images.forEach((image) => {
                    (image as HTMLImageElement).loading = "eager";
                }),
            );
            await expect
                .poll(
                    async () =>
                        page
                            .locator("main img")
                            .evaluateAll((images) =>
                                images
                                    .filter(
                                        (image) =>
                                            !(image as HTMLImageElement)
                                                .complete ||
                                            !(image as HTMLImageElement)
                                                .naturalWidth,
                                    )
                                    .map((image) => image.getAttribute("src")),
                            ),
                    { message: `assets on ${route} at ${width}px` },
                )
                .toEqual([]);
            if (width === 1440 || width === 390)
                await page.screenshot({
                    path: info.outputPath(
                        `${width}-${route.replace(/[^a-z\d]/gi, "-")}.png`,
                    ),
                    fullPage: true,
                    animations: "disabled",
                });
        }
    }
});

test("mobile header gives the search row back once the page scrolls", async ({
    page,
}, info) => {
    test.skip(info.project.name !== "mobile");
    await page.goto("/");
    const bar = page.locator(".site-header .header-top");
    const search = bar.getByRole("searchbox", { name: "Tìm kiếm sản phẩm" });
    const heading = page.getByRole("main").getByRole("heading", { level: 1 });
    for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(search).toBeVisible();
        // The search field has its own full-width row under the brand.
        expect((await search.boundingBox())!.width).toBeGreaterThan(width * 0.7);
        const tall = (await bar.boundingBox())!.height;
        expect(tall).toBeLessThanOrEqual(100);
        const before = (await heading.boundingBox())!.y;
        await page.evaluate(() => window.scrollTo(0, 300));
        await expect(search).toBeHidden();
        expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(60);
        expect((await bar.boundingBox())!.height).toBeLessThan(tall);
        // Collapsing must not move the page content under the reader.
        expect((await heading.boundingBox())!.y).toBeCloseTo(before - 300, 0);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(search).toBeVisible();
    }
});

test("auth dialog supports keyboard, shows passwords and returns focus", async ({
    page,
}) => {
    await page.goto("/");
    const trigger = page.getByRole("button", {
        name: "Đăng nhập / Đăng ký",
        exact: true,
    });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog
        .getByLabel("Mật khẩu", { exact: true })
        .fill("reown-test-password-2026");
    await dialog.getByRole("button", { name: "Hiện mật khẩu" }).click();
    await expect(
        dialog.getByLabel("Mật khẩu", { exact: true }),
    ).toHaveAttribute("type", "text");
    await dialog.locator("button[type=submit]").click();
    await expect(dialog.getByRole("alert")).toContainText("hợp lệ");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
});

test("registration fits short screens and keeps close reachable while scrolling", async ({
    page,
}, info) => {
    const sizes =
        info.project.name === "desktop"
            ? [
                  [1080, 650],
                  [768, 600],
                  [844, 390],
              ]
            : [
                  [390, 660],
                  [320, 568],
              ];
    await page.goto("/");
    for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const trigger = page.getByRole("button", {
            name: "Đăng nhập / Đăng ký",
            exact: true,
        });
        await trigger.click();
        const dialog = page.getByRole("dialog");
        await dialog
            .getByRole("button", { name: "Đăng ký", exact: true })
            .click();
        const bounds = await dialog.boundingBox();
        // Mobile auth dialog keeps a 12px gutter (auth.css, max-width: 767px).
        expect(bounds!.y).toBeGreaterThanOrEqual(11);
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height - 11);
        expect(bounds!.width).toBeLessThanOrEqual(width - 23);
        const tabs = dialog.locator(".auth-tabs");
        const tabBounds = await tabs.boundingBox();
        expect(tabBounds!.y).toBeGreaterThanOrEqual(bounds!.y);
        // Both labels stay on one line, including at 320px.
        expect(tabBounds!.height).toBeLessThan(60);
        await dialog.getByLabel("Họ và tên").focus();
        await dialog.locator("button[type=submit]").click();
        await expect(
            dialog.getByText("Nhập tên từ 1 đến 100 ký tự."),
        ).toBeVisible();
        const content = dialog.locator(".auth-layout");
        await content.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        expect(
            await content.evaluate((element) => element.scrollTop),
        ).toBeGreaterThan(0);
        expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
        const close = dialog.getByRole("button", { name: "Đóng", exact: true });
        const closeBounds = await close.boundingBox();
        expect(closeBounds!.y).toBeGreaterThanOrEqual(bounds!.y);
        expect(closeBounds!.y + closeBounds!.height).toBeLessThan(height - 11);
        await close.click();
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
    }
});
