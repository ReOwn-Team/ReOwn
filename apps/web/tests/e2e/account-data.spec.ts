import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import {
    test,
    expect,
    testPassword,
    accountEntry,
    type Page,
} from "./fixtures";

async function signIn(page: Page) {
    await page.goto("/account");
    await page
        .getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true })
        .click();
    const dialog = page.locator("dialog.auth-dialog");
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(testPassword);
    await dialog.locator('button[type="submit"]').click();
    await dialog.getByRole("button", { name: "Tôi là con người" }).click();
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("123456");
    await expect(dialog).toHaveCount(0);
    await page.goto("/account?tab=security");
}

const region = (page: Page, name: string) =>
    page.getByRole("region", { name });

test("export downloads the data file and reports a partial export", async ({
    page,
}) => {
    let truncated = false;
    await page.route("**/api/account/export", (route) =>
        route.fulfill({ json: { truncated, profile: { id: "u1" } } }),
    );
    await signIn(page);
    const panel = region(page, "Tải dữ liệu của bạn");
    const button = panel.getByRole("button", { name: "Tải dữ liệu" });

    const first = page.waitForEvent("download");
    await button.click();
    const download = await first;
    expect(download.suggestedFilename()).toBe("reown-data.json");
    expect(
        JSON.parse(await readFile(await download.path(), "utf8")),
    ).toEqual({ truncated: false, profile: { id: "u1" } });
    await expect(panel.getByRole("status")).toContainText("Đã tạo tệp");
    await expect(panel.getByRole("status")).not.toContainText("chưa đầy đủ");

    truncated = true;
    const second = page.waitForEvent("download");
    await button.click();
    await second;
    await expect(panel.getByRole("status")).toContainText("chưa đầy đủ");
});

test("export explains a rate limit", async ({ page }) => {
    await page.route("**/api/account/export", (route) =>
        route.fulfill({ status: 429, json: { errors: [] } }),
    );
    await signIn(page);
    const panel = region(page, "Tải dữ liệu của bạn");
    await panel.getByRole("button", { name: "Tải dữ liệu" }).click();
    await expect(panel.getByRole("alert")).toContainText("quá nhiều lần");
});

test("deletion states what is kept, needs a password and confirmation, then signs out", async ({
    page,
}) => {
    const sent: unknown[] = [];
    let outcome: { status: number; error?: string } = {
        status: 422,
        error: "CURRENT_PASSWORD_INVALID",
    };
    await page.route("**/api/v1/users/me", async (route) => {
        const request = route.request();
        if (request.method() !== "DELETE") return route.fallback();
        expect(request.headers()["x-reown-client"]).toBe("web");
        sent.push(request.postDataJSON());
        if (outcome.status === 204) return route.fulfill({ status: 204 });
        await route.fulfill({
            status: outcome.status,
            json: { errors: [], error: outcome.error },
        });
    });
    await signIn(page);
    const panel = region(page, "Xoá tài khoản");
    await expect(panel).toContainText("được giữ 90 ngày");
    await expect(panel).toContainText("đến khi báo cáo đóng, rồi thêm 30 ngày");

    await panel.getByRole("button", { name: "Xoá tài khoản" }).click();
    const password = panel.getByLabel("Mật khẩu hiện tại");
    const confirm = panel.getByRole("button", { name: "Xoá vĩnh viễn" });
    await expect(password).toBeFocused();
    await confirm.click();
    await expect(panel.getByRole("alert")).toHaveCount(2);
    await password.fill("not the password");
    await confirm.click();
    await expect(panel.getByRole("alert")).toContainText("ô xác nhận");
    expect(sent).toEqual([]);

    await panel.getByRole("checkbox").check();
    await confirm.click();
    await expect(panel.getByRole("alert")).toContainText(
        "Mật khẩu hiện tại không đúng",
    );

    outcome = { status: 409, error: "OPEN_ORDERS" };
    await password.fill(testPassword);
    await confirm.click();
    await expect(panel.getByRole("alert")).toContainText(
        "đơn hàng đang xử lý",
    );
    await expect(accountEntry(page)).toBeVisible();

    outcome = { status: 204 };
    await confirm.click();
    await expect(
        page.getByRole("heading", { name: "Đăng nhập để quản lý tài khoản" }),
    ).toBeVisible();
    await expect(
        page.locator("span", { hasText: "Tài khoản đã được xoá." }),
    ).toBeVisible();
    await expect(accountEntry(page)).toHaveCount(0);
    expect(sent.at(-1)).toEqual({ password: testPassword });
});

test("cancelling closes the form and clears what was typed", async ({
    page,
}) => {
    await signIn(page);
    const panel = region(page, "Xoá tài khoản");
    const open = panel.getByRole("button", { name: "Xoá tài khoản" });
    await open.click();
    await panel.getByLabel("Mật khẩu hiện tại").fill(testPassword);
    await panel.getByRole("button", { name: "Huỷ" }).click();
    await expect(open).toBeFocused();
    await open.click();
    await expect(panel.getByLabel("Mật khẩu hiện tại")).toHaveValue("");
});

test("data and deletion panels have no axe violations in light and dark", async ({
    page,
}) => {
    await signIn(page);
    await region(page, "Xoá tài khoản")
        .getByRole("button", { name: "Xoá tài khoản" })
        .click();
    // Keep the pointer off the buttons so hover colours do not skew contrast.
    await page.mouse.move(0, 0);
    for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // Let colour transitions settle before measuring contrast.
        await page.waitForTimeout(600);
        const results = await new AxeBuilder({ page })
            .include('section[aria-labelledby="export-title"]')
            .include('section[aria-labelledby="delete-title"]')
            .analyze();
        expect(results.violations, scheme).toEqual([]);
    }
});
