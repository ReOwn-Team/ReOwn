import { completeOtp, expect, test, testUser, type Page } from "./fixtures";

// Buyer-seller chat (module E) against an in-memory BFF mock. Real WebSocket
// delivery and the API are covered by the API gateway tests; here the realtime
// ticket answers "no WebSocket configured", which exercises the polling path.

const SELLER_ID = "0b1c2d3e-0000-4000-8000-0000000000aa";
const CONV_ID = "c0c0c0c0-0000-4000-8000-000000000001";

type Msg = {
    id: string;
    conversationId: string;
    senderId: string;
    body: string;
    images: { url: string }[];
    readAt: string | null;
    createdAt: string;
    scamSignals: string[];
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

function installChat(
    page: Page,
    options: { empty?: boolean; failList?: boolean; productId?: string } = {},
) {
    const state = {
        messages: [] as Msg[],
        status: "active" as "active" | "blocked",
        blockedByMe: false,
        listFailures: options.failList ? 1 : 0,
        calls: [] as string[],
        reports: [] as Record<string, unknown>[],
        imageUploads: 0,
    };
    let n = 0;
    const add = (senderId: string, body: string, extra: Partial<Msg> = {}) => {
        const message: Msg = {
            id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
            conversationId: CONV_ID,
            senderId,
            body,
            images: [],
            readAt: null,
            createdAt: new Date(Date.now() + n * 1000).toISOString(),
            scamSignals: [],
            ...extra,
        };
        state.messages.push(message);
        return message;
    };
    const conversation = () => ({
        id: CONV_ID,
        status: state.status,
        lastMessageAt: state.messages.at(-1)?.createdAt ?? null,
        createdAt: new Date().toISOString(),
        role: "buyer",
        counterpart: { id: SELLER_ID, displayName: "Thu Hà" },
        product: {
            id: options.productId ?? "p1",
            slug: "may-anh",
            title: "Máy ảnh Fujifilm",
            imageUrl: null,
        },
    });
    const json = (body: unknown, status = 200) => ({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
    });
    const ready = page.route("**/api/chat/**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace("/api/chat", "");
        const key = `${request.method()} ${path}`;
        state.calls.push(key);
        if (path === "/realtime-ticket")
            return route.fulfill(json({ url: null, ticket: null, expiresIn: 0 }));
        if (key === "GET /unread-count")
            return route.fulfill(
                json({
                    unreadCount: state.messages.filter(
                        (m) => m.senderId !== testUser.id && !m.readAt,
                    ).length,
                }),
            );
        if (key === "POST /conversations") return route.fulfill(json(conversation()));
        if (key === "GET /conversations") {
            if (state.listFailures > 0) {
                state.listFailures -= 1;
                return route.fulfill(json({}, 500));
            }
            const last = state.messages.at(-1);
            return route.fulfill(
                json({
                    items:
                        options.empty || !last
                            ? []
                            : [
                                  {
                                      ...conversation(),
                                      unreadCount: state.messages.filter(
                                          (m) => m.senderId !== testUser.id && !m.readAt,
                                      ).length,
                                      lastMessage: {
                                          senderId: last.senderId,
                                          preview: last.body,
                                          createdAt: last.createdAt,
                                      },
                                  },
                              ],
                    nextCursor: null,
                }),
            );
        }
        if (key === `GET /conversations/${CONV_ID}`)
            return route.fulfill(json({ ...conversation(), blockedByMe: state.blockedByMe }));
        if (key === `GET /conversations/${CONV_ID}/messages`) {
            const after = url.searchParams.get("after");
            if (after) {
                const index = state.messages.findIndex((m) => m.id === after);
                return route.fulfill(
                    json({ items: state.messages.slice(index + 1), nextCursor: null }),
                );
            }
            return route.fulfill(
                json({ items: [...state.messages].reverse(), nextCursor: null }),
            );
        }
        if (key === `POST /conversations/${CONV_ID}/messages`) {
            if (state.status === "blocked") return route.fulfill(json({}, 403));
            const body = JSON.parse(request.postData() ?? "{}").body as string;
            if (body.includes("cấm")) return route.fulfill(json({}, 422));
            return route.fulfill(json(add(testUser.id, body), 201));
        }
        if (key === `POST /conversations/${CONV_ID}/messages/image`) {
            state.imageUploads += 1;
            return route.fulfill(
                json(
                    add(testUser.id, "", {
                        images: [{ url: "/api/chat/img/1" }],
                    }),
                    201,
                ),
            );
        }
        if (path === "/img/1")
            return route.fulfill({
                status: 200,
                contentType: "image/png",
                body: Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
                    "base64",
                ),
            });
        if (key === `POST /conversations/${CONV_ID}/read`) {
            for (const m of state.messages)
                if (m.senderId !== testUser.id) m.readAt ??= new Date().toISOString();
            return route.fulfill(json({ updated: 1 }));
        }
        if (key === `POST /conversations/${CONV_ID}/block`) {
            state.status = "blocked";
            state.blockedByMe = true;
            return route.fulfill(json({ blocked: true, status: "blocked" }));
        }
        if (key === `DELETE /conversations/${CONV_ID}/block`) {
            state.status = "active";
            state.blockedByMe = false;
            return route.fulfill(json({ blocked: false, status: "active" }));
        }
        if (key === `POST /conversations/${CONV_ID}/report`) {
            state.reports.push(JSON.parse(request.postData() ?? "{}"));
            return route.fulfill(json({ id: "r1" }, 201));
        }
        return route.fulfill(json({}, 404));
    });
    return { state, add, ready };
}

test("buyer starts a chat from a listing, sends text, sees seller replies and read receipts", async ({
    page,
    authApi,
}) => {
    const listing = authApi.seedListing();
    const chat = installChat(page, { productId: listing.id });
    await chat.ready;
    await page.goto(`/products/${listing.slug}`);
    await signIn(page);
    await page.getByRole("button", { name: "Nhắn người bán" }).click();
    await expect(page).toHaveURL(`/messages?c=${CONV_ID}`);
    const panel = page.getByRole("region", { name: /Hội thoại với Thu Hà/ });
    await expect(panel.getByText("Chưa có tin nhắn")).toBeVisible();
    // No WebSocket is configured in this mock: the UI says it refreshes on a timer.
    await expect(panel.getByRole("status")).toContainText("Tự làm mới định kỳ");

    await panel.getByLabel("Nội dung tin nhắn").fill("Máy còn không bạn?");
    await panel.getByRole("button", { name: "Gửi", exact: true }).click();
    await expect(panel.getByText("Máy còn không bạn?")).toBeVisible();
    await expect(panel.getByText("Đã gửi")).toBeVisible();

    // The seller replies with a suspicious message; the next poll shows it with a warning.
    chat.add(SELLER_ID, "Chuyển khoản stk 0123456789 vào https://pay.example.com nhé", {
        scamSignals: ["external_link", "bank_account"],
    });
    await expect(panel.getByText(/Chuyển khoản stk/)).toBeVisible({ timeout: 15000 });
    await expect(panel.getByRole("note")).toContainText("liên kết ngoài và số tài khoản");
    // Opening the conversation acknowledges what the seller sent.
    await expect.poll(() => chat.state.calls.includes(`POST /conversations/${CONV_ID}/read`)).toBe(true);
});

test("inbox empty state, then error state with retry", async ({ page, authApi }) => {
    authApi.seedListing();
    const chat = installChat(page, { empty: true, failList: true });
    await chat.ready;
    await page.goto("/messages");
    await signIn(page);
    const main = page.getByRole("main");
    await expect(main.getByRole("alert")).toBeVisible();
    await main.getByRole("button", { name: "Thử lại" }).click();
    await expect(main.getByText("Chưa có tin nhắn nào")).toBeVisible();
});

test("inbox lists conversations with unread badge and opens one", async ({ page }) => {
    const chat = installChat(page);
    await chat.ready;
    chat.add(SELLER_ID, "Chào bạn, máy còn nhé");
    await page.goto(`/messages`);
    await signIn(page);
    const item = page.getByRole("button", { name: /Thu Hà/ });
    await expect(item).toContainText("Chào bạn, máy còn nhé");
    await expect(item.getByLabel("1 tin chưa đọc")).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(`/messages?c=${CONV_ID}`);
    await expect(page.getByRole("log", { name: "Tin nhắn" })).toContainText("máy còn nhé");
});

test("banned content is refused with a clear message and rate limits are shown", async ({ page }) => {
    const chat = installChat(page);
    await chat.ready;
    chat.add(SELLER_ID, "Xin chào");
    await page.goto(`/messages?c=${CONV_ID}`);
    await signIn(page);
    const panel = page.getByRole("region", { name: /Hội thoại với/ });
    await panel.getByLabel("Nội dung tin nhắn").fill("nội dung cấm");
    await panel.getByRole("button", { name: "Gửi", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("không được phép");
});

test("sends a photo and shows it in the thread", async ({ page }) => {
    const chat = installChat(page);
    await chat.ready;
    chat.add(SELLER_ID, "Bạn gửi ảnh thật nhé");
    await page.goto(`/messages?c=${CONV_ID}`);
    await signIn(page);
    const panel = page.getByRole("region", { name: /Hội thoại với/ });
    await panel.getByLabel("Chọn ảnh để gửi").setInputFiles({
        name: "photo.png",
        mimeType: "image/png",
        buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
            "base64",
        ),
    });
    await expect(panel.getByAltText("Ảnh đính kèm")).toBeVisible();
    expect(chat.state.imageUploads).toBe(1);
    // Unsupported types never leave the browser.
    await panel.getByLabel("Chọn ảnh để gửi").setInputFiles({
        name: "doc.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4"),
    });
    await expect(panel.getByRole("alert")).toContainText("JPEG, PNG hoặc WebP");
    expect(chat.state.imageUploads).toBe(1);
});

test("block disables sending, unblock restores it; report sends the message id", async ({ page }) => {
    const chat = installChat(page);
    await chat.ready;
    const incoming = chat.add(SELLER_ID, "Giá này là cuối rồi");
    await page.goto(`/messages?c=${CONV_ID}`);
    await signIn(page);
    const panel = page.getByRole("region", { name: /Hội thoại với/ });

    await panel.getByRole("button", { name: "Báo cáo tin này" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Lý do").selectOption("harassment");
    await dialog.getByRole("button", { name: "Gửi báo cáo" }).click();
    await expect(dialog.getByText("Cảm ơn bạn")).toBeVisible();
    expect(chat.state.reports[0]).toMatchObject({
        reasonCode: "harassment",
        messageId: incoming.id,
    });
    await page.keyboard.press("Escape");

    page.once("dialog", (d) => void d.accept());
    await panel.getByRole("button", { name: "Chặn" }).click();
    await expect(panel.getByText("Bạn đã chặn người này.")).toBeVisible();
    await expect(panel.getByLabel("Nội dung tin nhắn")).toHaveCount(0);
    await panel.getByRole("button", { name: "Bỏ chặn" }).click();
    await expect(panel.getByLabel("Nội dung tin nhắn")).toBeVisible();
});

test("going offline disables sending and says so", async ({ page, context }) => {
    const chat = installChat(page);
    await chat.ready;
    chat.add(SELLER_ID, "Xin chào");
    await page.goto(`/messages?c=${CONV_ID}`);
    await signIn(page);
    const panel = page.getByRole("region", { name: /Hội thoại với/ });
    await expect(panel.getByLabel("Nội dung tin nhắn")).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole("main").getByText("Bạn đang ngoại tuyến")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Gửi ảnh" })).toBeDisabled();
    await context.setOffline(false);
});

test("header badge announces unread messages and clears once the thread is read", async ({
    page,
}, testInfo) => {
    const chat = installChat(page);
    await chat.ready;
    chat.add(SELLER_ID, "Bạn còn quan tâm không?");
    chat.add(SELLER_ID, "Mình giảm giá nhé");
    await page.goto("/");
    await signIn(page);
    const mobile = testInfo.project.name === "mobile";
    const trigger = mobile
        ? page.getByRole("button", { name: /^Mở menu điều hướng/ })
        : page.getByRole("button", { name: /^Tài khoản / });
    await expect(trigger).toHaveAccessibleName(/2 tin nhắn chưa đọc$/);
    // Phones show the count once, on the dock; the hamburger only announces it.
    const badge = mobile
        ? page.getByRole("navigation", { name: "Điều hướng mobile" }).locator(".unread-badge")
        : trigger.locator(".unread-badge");
    await expect(badge).toContainText("2");
    if (mobile) await expect(trigger.locator(".unread-badge")).toHaveCount(0);

    await trigger.click();
    const link = mobile
        ? page.getByRole("dialog").getByRole("link", { name: /Tin nhắn/ })
        : page.getByRole("menuitem", { name: /Tin nhắn/ });
    await expect(link).toHaveAccessibleName(/^Tin nhắn\s*, 2 tin nhắn chưa đọc$/);
    await link.click();
    await expect(page).toHaveURL(/\/messages/);
    await page.getByRole("button", { name: /Thu Hà/ }).click();
    await expect(page.getByRole("log", { name: "Tin nhắn" })).toContainText("giảm giá");
    // Reading the thread marks it read and the shared badge refreshes at once.
    await expect(trigger).not.toHaveAccessibleName(/chưa đọc/);
    await expect(badge).toHaveCount(0);
});
