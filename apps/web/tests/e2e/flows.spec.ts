import { accountEntry, completeOtp } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

async function login(page: Page) {
    const trigger = page.getByRole("button", {
        name: "Đăng nhập / Đăng ký",
        exact: true,
    });
    // On mobile some routes (e.g. checkout) hide the bottom nav; sign-in lives in the menu.
    if (!(await trigger.isVisible())) {
        await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    }
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog
        .getByLabel("Mật khẩu", { exact: true })
        .fill("reown-test-password-2026");
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
    await expect(dialog).toHaveCount(0);
}

test("browse keeps filters in URL, removes them individually and recovers", async ({
    page,
    authApi,
}) => {
    // A per-run word keeps the URL out of the Next.js data cache of earlier runs.
    const tag = `may${Date.now().toString(36)}`;
    authApi.seedListing({ title: `Laptop Dell ${tag}`, category: "Laptop", price: 4_500_000 });
    authApi.seedListing({ title: `Laptop ThinkPad ${tag}`, category: "Laptop", price: 7_000_000 });
    await page.goto(`/browse?q=${tag}`);
    await page.getByRole("button", { name: "Bộ lọc", exact: true }).click();
    await page
        .getByRole("radio", { name: "Dưới 100.000₫", exact: true })
        .click();
    await expect(page.getByRole("button", { name: "Xem 0 kết quả" })).toBeVisible();
    await page.getByRole("button", { name: "Xem 0 kết quả" }).click();
    await expect(page).toHaveURL(/budget=100000/);
    await expect(
        page.getByRole("heading", { name: "Không tìm thấy sản phẩm phù hợp" }),
    ).toBeVisible();
    await page
        .getByRole("button", { name: "Bỏ lọc ngân sách", exact: true })
        .click();
    await expect(
        page.getByRole("heading", { name: "2 sản phẩm", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
        page.getByRole("heading", { name: "2 sản phẩm", exact: true }),
    ).toBeVisible();
});

test("browse filter drawer applies, shows removable chips and returns focus", async ({
    page,
    authApi,
}) => {
    const tag = `loc${Date.now().toString(36)}`;
    authApi.seedListing({ title: `Máy A ${tag}`, category: "Laptop", condition: "Như mới" });
    authApi.seedListing({ title: `Máy B ${tag}`, category: "Laptop", condition: "Dùng tốt" });
    await page.goto(`/browse?q=${tag}`);
    const trigger = page.getByRole("button", { name: "Bộ lọc", exact: true });
    await trigger.click();
    const drawer = page.getByRole("dialog", { name: "Bộ lọc sản phẩm" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("radio", { name: "Như mới", exact: true }).click();
    await expect(page).toHaveURL(/condition=/);
    await expect(drawer.getByRole("button", { name: /^Xem 1 kết quả/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(
        page.getByRole("button", { name: "Bộ lọc · 1", exact: true }),
    ).toBeFocused();
    await expect(
        page.getByRole("heading", { name: "1 sản phẩm", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Bỏ lọc tình trạng" }).click();
    await expect(page).not.toHaveURL(/condition=/);
    await page.getByRole("button", { name: "Đồ điện tử", exact: true }).click();
    await expect(page).toHaveURL(/category=/);
    await page.getByRole("button", { name: "Xóa tất cả" }).click();
    await expect(page).toHaveURL(/\/browse$/);
});

test("unsaving from the product page removes it from the saved list", async ({
    page,
    authApi,
}) => {
    authApi.market.favorites = ["Laptop", "Tai nghe", "Sách"].map(
        (title) => authApi.seedListing({ title }).id,
    );
    // Product cards no longer carry a save button; unsaving happens on the product page.
    await page.goto("/saved");
    await login(page);
    const cards = page.locator(".product-grid .product-card");
    await expect(cards).toHaveCount(3);
    await cards.first().locator(".product-copy a").click();
    await expect(page).toHaveURL(/\/products\//);
    const unsave = page
        .getByRole("main")
        .getByRole("button", { name: "Bỏ lưu sản phẩm", exact: true })
        .first();
    await unsave.click();
    await expect(
        page
            .getByRole("main")
            .getByRole("button", { name: "Lưu sản phẩm", exact: true })
            .first(),
    ).toHaveAttribute("aria-pressed", "false");
    await page.goto("/saved");
    await expect(cards).toHaveCount(2);
});

test("saving resumes after login and survives reload", async ({
    page,
    authApi,
}) => {
    await page.goto(`/products/${authApi.seedListing({ title: "Máy ảnh cho người mới bắt đầu" }).slug}`);
    await page
        .getByRole("main")
        .getByRole("button", { name: "Lưu sản phẩm", exact: true })
        .first()
        .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog
        .getByLabel("Mật khẩu", { exact: true })
        .fill("reown-test-password-2026");
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
    await expect(dialog).toHaveCount(0);
    await expect(
        page
            .locator(".product-purchase")
            .getByRole("button", { name: "Bỏ lưu sản phẩm", exact: true })
            .first(),
    ).toHaveAttribute("aria-pressed", "true");
    await page.goto("/saved");
    await expect(
        page.getByRole("link", {
            name: "Máy ảnh cho người mới bắt đầu",
            exact: true,
        }),
    ).toBeVisible();
    await page.reload();
    await expect(
        page.getByRole("link", {
            name: "Máy ảnh cho người mới bắt đầu",
            exact: true,
        }),
    ).toBeVisible();
});

test("saving a product shows a detailed toast with keyboard undo and dismiss", async ({
    page,
    authApi,
}) => {
    await page.goto(`/products/${authApi.seedListing({ title: "Máy ảnh cho người mới bắt đầu" }).slug}`);
    await login(page);
    const save = page.locator(".product-purchase .save-button").first();
    await save.click();

    const toast = page.getByRole("region", {
        name: "Đã lưu sản phẩm",
        exact: true,
    });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Máy ảnh cho người mới bắt đầu");
    await expect(toast).toContainText("Đã lưu vào mục yêu thích");
    const undo = toast.getByRole("button", { name: "Hoàn tác", exact: true });
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(toast).toHaveCount(0);
    await expect(save).toHaveAttribute("aria-pressed", "false");
    await expect(save).toHaveAccessibleName("Lưu sản phẩm");

    await save.click();
    await expect(toast).toBeVisible();
    const dismiss = toast.getByRole("button", { name: /Đóng thông báo lưu/ });
    await dismiss.focus();
    await page.keyboard.press("Enter");
    await expect(toast).toHaveCount(0);
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(save).toHaveAccessibleName("Bỏ lưu sản phẩm");

    await save.click();
    await expect(toast).toHaveCount(0);
    await expect(page.getByText("Đã bỏ lưu sản phẩm.")).toHaveCount(0);
    await expect(save).toHaveAttribute("aria-pressed", "false");
});

test("draft images, publishing, editing and hiding remain consistent after reload", async ({
    page,
    authApi,
}) => {
    await page.goto("/sell");
    await login(page);
    const main = page.getByRole("main");
    await main
        .getByRole("button", { name: "Gửi duyệt", exact: true })
        .first()
        .click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await page
        .getByLabel("Tên sản phẩm", { exact: true })
        .fill("Bàn học gấp gọn");
    await page.getByLabel("Giá bán (đ)").fill("250000");
    await page
        .getByLabel("Mô tả chi tiết")
        .fill(
            "Bàn học gấp gọn đã dùng một kỳ, chắc chắn, phù hợp phòng trọ nhỏ.",
        );
    await page
        .getByLabel("Ảnh sản phẩm", { exact: true })
        .setInputFiles("public/figma/chair.png");
    await expect(
        page.getByAltText("Ảnh sản phẩm 1", { exact: true }),
    ).toBeVisible();
    await page
        .getByLabel("Ảnh sản phẩm", { exact: true })
        .setInputFiles("public/figma/laptop.png");
    await page
        .getByRole("button", { name: "Đặt làm ảnh bìa", exact: true })
        .click();
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(page.getByRole("status")).toContainText("Đã lưu bản nháp");
    await page.reload();
    await expect(page.getByLabel("Tên sản phẩm", { exact: true })).toHaveValue(
        "Bàn học gấp gọn",
    );
    await page
        .getByLabel("Tôi xác nhận thông tin phản ánh đúng tình trạng sản phẩm.")
        .check();
    await main
        .getByRole("button", { name: "Gửi duyệt", exact: true })
        .first()
        .click();
    await page
        .getByRole("dialog")
        .getByRole("button", { name: "Quản lý tin đăng" })
        .click();
    const card = page
        .getByRole("article")
        .filter({ hasText: "Bàn học gấp gọn" });
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: "Chỉnh sửa" }).click();
    await page.getByLabel("Giá bán (đ)").fill("230000");
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(page.getByRole("status")).toContainText("Đã lưu bản nháp");
    await page.reload();
    await expect(page.getByLabel("Giá bán (đ)")).toHaveValue("230000");
    await page
        .getByLabel("Tôi xác nhận thông tin phản ánh đúng tình trạng sản phẩm.")
        .check();
    await main
        .getByRole("button", { name: "Lưu thay đổi tin đăng", exact: true })
        .first()
        .click();
    await page
        .getByRole("dialog")
        .getByRole("button", { name: "Quản lý tin đăng" })
        .click();
    await expect(card).toContainText("230.000₫");
    await expect(card).toContainText("Chờ duyệt");
    await expect(
        card.getByRole("button", { name: "Hiện lại", exact: true }),
    ).toHaveCount(0);
    authApi.approveProduct("Bàn học gấp gọn");
    await page.reload();
    await card.getByRole("button", { name: /^Thêm thao tác:/ }).click();
    await page.getByRole("menuitem", { name: "Ẩn tin", exact: true }).click();
    await page.goto("/browse?q=Bàn học gấp gọn");
    await expect(
        page.getByRole("heading", { name: "0 sản phẩm", exact: true }),
    ).toBeVisible();
    await expect(
        accountEntry(page),
    ).toBeVisible();
    await page.goto("/listings");
    await card.getByRole("button", { name: /^Thêm thao tác:/ }).click();
    await page.getByRole("menuitem", { name: "Hiện lại", exact: true }).click();
    await card
        .getByRole("link", { name: "Bàn học gấp gọn", exact: true })
        .click();
    await expect(
        main.getByRole("heading", { level: 1, name: "Bàn học gấp gọn" }),
    ).toBeVisible();
    await page.reload();
    await expect(
        main.getByRole("heading", { level: 1, name: "Bàn học gấp gọn" }),
    ).toBeVisible();
});

test("account navigation, recipient validation work", async ({
    page,
    authApi,
}) => {
    await page.goto("/account");
    await login(page);
    await expect(page.locator("h1:not(.sr-only)")).toHaveCount(0);
    const mobileMenu = page.locator(".account-mobile-menu > summary");
    if (await mobileMenu.isVisible()) await mobileMenu.click();
    await page
        .getByRole("navigation", { name: "Quản lý tài khoản" })
        .getByRole("link", { name: "Địa chỉ nhận hàng" })
        .click();
    await page
        .getByRole("button", { name: "Thêm địa chỉ", exact: true })
        .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Lưu người nhận" }).click();
    // Six required fields (module B structured address).
    await expect(dialog.getByRole("alert")).toHaveCount(6);
    await dialog.getByLabel("Họ và tên người nhận").fill("Nguyễn An");
    await dialog
        .getByLabel("Số điện thoại", { exact: true })
        .fill("0901234567");
    await dialog.getByLabel("Tỉnh / Thành phố").fill("TP. Hồ Chí Minh");
    await dialog.getByLabel("Quận / Huyện").fill("Gò Vấp");
    await dialog.getByLabel("Phường / Xã").fill("Phường 5");
    await dialog.getByLabel("Số nhà, tên đường").fill("123 Nguyễn Văn Bảo");
    await dialog.getByRole("button", { name: "Lưu người nhận" }).click();
    await expect(dialog).toHaveCount(0);
    expect(authApi.market.addresses).toHaveLength(1);
    await page.goto("/account");
    await page.reload();
    await expect(
        accountEntry(page),
    ).toBeVisible();
});

test("pages and dialogs have no axe violations", async ({ page, authApi }) => {
    test.setTimeout(90000);
    const listing = authApi.seedListing();
    const violations: Array<{ path: string; issues: string[] }> = [];
    await page.goto(`/checkout?product=${listing.id}`);
    await login(page);
    await page
        .getByRole("main")
        .getByRole("button", { name: "Đặt mua (trả tiền mặt khi gặp)" })
        .click();
    await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}\?created=1$/);
    const orderPath = new URL(page.url()).pathname;
    authApi.market.orders.get(orderPath.split("/").at(-1)!)!.status = "cancelled";
    const second = authApi.seedListing({ title: "Ghế văn phòng" });
    for (const path of [
        "/",
        "/browse",
        `/products/${listing.slug}`,
        `/checkout?product=${second.id}`,
        orderPath,
        `/sellers/${authApi.market.seller.id}`,
        "/sell",
        "/saved",
        "/orders",
        "/listings",
        "/sales",
        "/account",
    ]) {
        await page.goto(path);
        await expect(page.getByRole("main")).toBeVisible();
        await expect(
            page.getByRole("main").locator("[aria-busy=true]"),
        ).toHaveCount(0);
        await page.evaluate(() =>
            Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
        );
        const result = await new AxeBuilder({ page }).analyze();
        if (result.violations.length)
            violations.push({
                path,
                issues: result.violations.flatMap((issue) =>
                    issue.nodes.map((node) => `${issue.id}: ${node.html}`),
                ),
            });
    }
    await page.goto("/account?tab=kyc");
    await expect(page.getByRole("dialog")).toBeVisible();
    const modalResult = await new AxeBuilder({ page }).analyze();
    if (modalResult.violations.length)
        violations.push({
            path: "verification dialog",
            issues: modalResult.violations.flatMap((issue) =>
                issue.nodes.map((node) => `${issue.id}: ${node.html}`),
            ),
        });
    expect(violations).toEqual([]);
});
