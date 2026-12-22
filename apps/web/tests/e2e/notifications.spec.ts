import { completeOtp, expect, test, type Page } from "./fixtures";

// In-app notification center against an in-memory BFF mock. The real API
// behaviour (events, cursor paging, ownership) is covered by API unit tests.

type Item = {
    id: string;
    type: string;
    payload: { title: string; body: string; href: string };
    readAt: string | null;
    createdAt: string;
};

async function signIn(page: Page) {
    const trigger = page.getByRole("button", { name: "Đăng nhập / Đăng ký", exact: true });
    if (!(await trigger.isVisible()))
        await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email hoặc số điện thoại").fill("nguyenan@example.com");
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill("reown-test-password-2026");
    await dialog.locator("button[type=submit]").click();
    await completeOtp(page);
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function installNotifications(page: Page, count = 2) {
    const items: Item[] = Array.from({ length: count }, (_, i) => ({
        id: uuid(i + 1),
        type: i === 0 ? "order_update" : "price_drop",
        payload: {
            title: i === 0 ? "Người bán đã xác nhận đơn" : "Tin bạn lưu vừa giảm giá",
            body: i === 0 ? "Đơn RO-1: đơn hàng đã được xác nhận." : "Máy ảnh giảm giá.",
            href: i === 0 ? "/orders" : "/saved",
        },
        readAt: null,
        createdAt: new Date(Date.now() - i * 60_000).toISOString(),
    }));
    const calls: string[] = [];
    const json = (body: unknown, status = 200) => ({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
    });
    const ready = page.route("**/api/notifications/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace("/api/notifications", "");
        const key = `${request.method()} ${path}`;
        calls.push(key);
        if (key === "GET /unread-count")
            return route.fulfill(
                json({ unreadCount: items.filter((i) => !i.readAt).length }),
            );
        if (key === "POST /read-all") {
            for (const item of items) item.readAt ??= new Date().toISOString();
            return route.fulfill(json({ updated: items.length }));
        }
        const one = /^POST \/([^/]+)\/read$/.exec(key);
        if (one) {
            const item = items.find((i) => i.id === one[1]);
            if (item) item.readAt ??= new Date().toISOString();
            return route.fulfill(json({ id: one[1], read: true }));
        }
        return route.fulfill(json({}, 404));
    });
    const list = page.route(/\/api\/notifications(\?.*)?$/, (route) =>
        route.fulfill(json({ items, nextCursor: null })),
    );
    return { ready: Promise.all([ready, list]), calls };
}

test("bell announces the unread count and the page marks everything read", async ({
    page,
}, testInfo) => {
    const mock = installNotifications(page);
    await mock.ready;
    await page.goto("/");
    await signIn(page);
    if (testInfo.project.name === "mobile") {
        // The header bell is a desktop control; on mobile the menu carries the link.
        await page.getByRole("button", { name: /^Mở menu điều hướng/ }).click();
        const link = page.getByRole("dialog").getByRole("link", { name: /Thông báo/ });
        await expect(link).toHaveAccessibleName(/^Thông báo\s*, 2 thông báo chưa đọc$/);
        await link.click();
    } else {
        const bell = page.getByRole("link", { name: /^Thông báo/ }).first();
        await expect(bell).toHaveAccessibleName("Thông báo, 2 thông báo chưa đọc");
        await expect(bell.locator(".unread-badge")).toHaveText("2");
        await bell.click();
    }
    await expect(page).toHaveURL(/\/notifications/);
    const list = page.getByRole("list", { name: "Danh sách thông báo" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText("Người bán đã xác nhận đơn");

    await page.getByRole("button", { name: "Đánh dấu tất cả đã đọc" }).click();
    await expect(page.getByRole("button", { name: "Đánh dấu tất cả đã đọc" })).toBeDisabled();
    await expect(page.locator(".notification-item[data-unread=true]")).toHaveCount(0);
    if (testInfo.project.name !== "mobile")
        await expect(page.locator(".notification-bell .unread-badge")).toHaveCount(0);
});

test("opening a notification marks it read and follows its link", async ({ page }) => {
    const mock = installNotifications(page);
    await mock.ready;
    await page.goto("/notifications");
    await signIn(page);
    await page.getByRole("link", { name: /Tin bạn lưu vừa giảm giá/ }).click();
    await expect(page).toHaveURL(/\/saved/);
    expect(mock.calls).toContain(`POST /${uuid(2)}/read`);
});

test("shows an empty state when there is nothing yet", async ({ page }) => {
    const mock = installNotifications(page, 0);
    await mock.ready;
    await page.goto("/notifications");
    await signIn(page);
    await expect(page.getByText("Chưa có thông báo nào")).toBeVisible();
});
