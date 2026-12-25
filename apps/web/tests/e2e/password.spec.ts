import { test, expect, testPassword, accountEntry } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";

const newPassword = "a brand new passphrase";

async function openForgot(page: import("@playwright/test").Page) {
    await page.goto("/account");
    await page
        .getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true })
        .click();
    const dialog = page.locator("dialog.auth-dialog");
    await dialog.getByRole("button", { name: "Quên mật khẩu?" }).click();
    return dialog;
}
async function requestCode(
    dialog: import("@playwright/test").Locator,
    email: string,
) {
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByRole("button", { name: "Gửi mã xác nhận" }).click();
    await dialog.getByRole("button", { name: "Tôi là con người" }).click();
    await expect(
        dialog.getByRole("heading", { name: "Đặt lại mật khẩu" }),
    ).toBeFocused();
}

test("forgot password: request, reset, then log in with the new password", async ({
    page,
    authApi,
}) => {
    const dialog = await openForgot(page);
    await expect(
        dialog.getByRole("heading", { name: "Quên mật khẩu?" }).first(),
    ).toBeFocused();
    await requestCode(dialog, "nguyenan@example.com");
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("123456");
    await dialog.getByLabel("Mật khẩu mới", { exact: true }).fill(newPassword);
    await dialog
        .getByLabel("Nhập lại mật khẩu mới", { exact: true })
        .fill(newPassword);
    await dialog.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
    await expect(dialog.getByRole("status")).toContainText("đã được cập nhật");
    expect(
        authApi.requests.some(
            (r) =>
                r.path === "/api/auth/password-reset" &&
                r.body.newPassword === newPassword,
        ),
    ).toBe(true);
    await dialog.getByRole("button", { name: "Đăng nhập", exact: true }).last().click();
    await dialog
        .getByLabel("Email hoặc số điện thoại")
        .fill("nguyenan@example.com");
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(newPassword);
    await dialog.locator('button[type="submit"]').click();
    await dialog.getByRole("button", { name: "Tôi là con người" }).click();
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("123456");
    await expect(dialog).toHaveCount(0);
    await expect(accountEntry(page)).toBeVisible();
});

test("an unknown email looks identical to a known one", async ({ page }) => {
    const dialog = await openForgot(page);
    await requestCode(dialog, "nobody@example.com");
    await expect(dialog.getByText("Nếu email")).toContainText("có tài khoản");
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("123456");
    await dialog.getByLabel("Mật khẩu mới", { exact: true }).fill(newPassword);
    await dialog
        .getByLabel("Nhập lại mật khẩu mới", { exact: true })
        .fill(newPassword);
    await dialog.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Mã không đúng");
});

test("validation, wrong code, resend and expiry states", async ({
    page,
    authApi,
}) => {
    authApi.otpResendAfter = 0;
    const dialog = await openForgot(page);
    await dialog.getByRole("button", { name: "Gửi mã xác nhận" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Nhập email hợp lệ");
    await expect(dialog.getByLabel("Email")).toBeFocused();
    await requestCode(dialog, "nguyenan@example.com");
    const submit = dialog.getByRole("button", { name: "Đặt lại mật khẩu" });
    await submit.click();
    await expect(dialog.getByRole("alert").first()).toContainText("6 chữ số");
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("000000");
    await dialog.getByLabel("Mật khẩu mới", { exact: true }).fill(newPassword);
    await dialog
        .getByLabel("Nhập lại mật khẩu mới", { exact: true })
        .fill("something else entirely");
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText("chưa khớp");
    await dialog
        .getByLabel("Nhập lại mật khẩu mới", { exact: true })
        .fill(newPassword);
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText("Mã không đúng");
    await dialog.getByRole("button", { name: "Gửi lại mã" }).click();
    await dialog.getByLabel("Mã xác nhận", { exact: true }).fill("654321");
    await submit.click();
    await expect(dialog.getByRole("status")).toContainText("đã được cập nhật");
});

test("an expired code disables the form and announces it", async ({
    page,
    authApi,
}) => {
    authApi.resetExpiresIn = 1;
    const dialog = await openForgot(page);
    await requestCode(dialog, "nguyenan@example.com");
    await expect(dialog.getByRole("alert")).toContainText("Mã đã hết hạn", {
        timeout: 5000,
    });
    await expect(
        dialog.getByRole("button", { name: "Đặt lại mật khẩu" }),
    ).toBeDisabled();
});

test("rate limit shows a cooldown on the request step", async ({
    page,
    authApi,
}) => {
    authApi.forgotFailure = 429;
    const dialog = await openForgot(page);
    await dialog.getByLabel("Email").fill("nguyenan@example.com");
    await dialog.getByRole("button", { name: "Gửi mã xác nhận" }).click();
    await dialog.getByRole("button", { name: "Tôi là con người" }).click();
    await expect(dialog.getByRole("alert")).toContainText("quá nhiều lần");
    await expect(
        dialog.getByRole("button", { name: /Thử lại sau/ }),
    ).toBeDisabled();
});

test("forgot-password dialog has no axe violations in light and dark", async ({
    page,
}) => {
    const dialog = await openForgot(page);
    // Keep the pointer off the buttons so hover colours do not skew contrast.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(600);
    for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // Let colour transitions settle before measuring contrast.
        await page.waitForTimeout(600);
        const results = await new AxeBuilder({ page })
            .include("dialog.auth-dialog")
            .analyze();
        expect(results.violations, scheme).toEqual([]);
    }
    await expect(dialog).toBeVisible();
});

async function signIn(page: import("@playwright/test").Page) {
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

test("change password requires the current password and keeps this session", async ({
    page,
}) => {
    await signIn(page);
    const form = page.getByRole("region", { name: "Đổi mật khẩu" });
    await form.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(form.getByRole("alert").first()).toContainText(
        "Nhập mật khẩu hiện tại",
    );
    await form.getByLabel("Mật khẩu hiện tại").fill("not the password");
    await form.getByLabel("Mật khẩu mới", { exact: true }).fill(newPassword);
    await form.getByLabel("Nhập lại mật khẩu mới").fill(newPassword);
    await form.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(form.getByRole("alert")).toContainText(
        "Mật khẩu hiện tại không đúng",
    );
    await form.getByLabel("Mật khẩu hiện tại").fill(testPassword);
    await form.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(form.getByRole("status")).toContainText("Đã đổi mật khẩu");
    await expect(form.getByLabel("Mật khẩu hiện tại")).toHaveValue("");
    await expect(accountEntry(page)).toBeVisible();
});

test("change password form has no axe violations in light and dark", async ({
    page,
}) => {
    await signIn(page);
    // Keep the pointer off the buttons so hover colours do not skew contrast.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(600);
    for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // Let colour transitions settle before measuring contrast.
        await page.waitForTimeout(600);
        const results = await new AxeBuilder({ page })
            .include('section[aria-labelledby="pw-title"]')
            .analyze();
        expect(results.violations, scheme).toEqual([]);
    }
});
