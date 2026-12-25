/* eslint-disable @typescript-eslint/no-require-imports -- see below */
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";

// Server modules are exercised in-process: the API and Redis are replaced by
// in-memory fakes, so no page or running backend is involved.
// Modules are loaded with require(), not import(): on Node 22 a dynamic import
// goes through the ESM loader, where Playwright does not apply the "@/" path
// alias to the imports inside the loaded files.
function stubModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeJS.Module;
}
stubModule("server-only", {});
stubModule("next/headers", {
  headers: async () => new Headers({ "x-real-ip": "203.0.113.7" }),
});

const ORIGIN = "http://localhost:3001";
const SESSION_ID = "a".repeat(43);
const ID = "11111111-1111-4111-8111-111111111111";
const redis = new Map<string, string>();

async function sendCommand(args: string[]) {
  const [name, key] = args;
  if (name === "GET") return redis.get(key) ?? null;
  if (name === "DEL") return redis.delete(key) ? 1 : 0;
  if (name === "SET") {
    if (args.includes("NX") && redis.has(key)) return null;
    redis.set(key, args[2]);
    return "OK";
  }
  // EVAL: owner-checked save (two keys) or lock release (one key).
  const keys = Number(args[2]);
  if (redis.get(args[3]) !== args[3 + keys]) return 0;
  if (keys === 2) redis.set(args[4], args[6]);
  else redis.delete(args[3]);
  return 1;
}

type Call = { url: string; method: string; headers: Headers; body: string };
let calls: Call[] = [];
let api: (call: Call) => Response = () => Response.json({});
const realFetch = globalThis.fetch;

const user = {
  id: ID,
  displayName: "Test User",
  email: "test@example.com",
  phone: "+84901234567",
  emailVerified: 1,
  phoneVerified: 0,
  kycStatus: 0,
  role: "user",
  status: "active",
  createdAt: "2026-01-01T00:00:00.000Z",
};

async function seedSession() {
  const { sessionKey } = (require("../../src/lib/auth/server/store") as typeof import("../../src/lib/auth/server/store"));
  redis.set(
    sessionKey(SESSION_ID),
    JSON.stringify({
      user,
      accessToken: "access-1",
      accessExpiresAt: Date.now() + 600_000,
      refreshCookie: "reown_refresh=abc",
      expiresAt: Date.now() + 3_600_000,
    }),
  );
  return sessionKey(SESSION_ID);
}

const refreshed = () =>
  Response.json(
    { user, accessToken: "access-2", tokenType: "Bearer", expiresIn: 900 },
    {
      headers: {
        "set-cookie": `reown_refresh=def; Path=/; Expires=${new Date(Date.now() + 3_600_000).toUTCString()}`,
      },
    },
  );

function request(
  path: string,
  init: { method?: string; body?: BodyInit; headers?: Record<string, string> } = {},
) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    body: init.body,
    ...(init.body ? { duplex: "half" } : {}),
    headers: {
      cookie: `reown_web_session=${SESSION_ID}`,
      origin: ORIGIN,
      "x-reown-client": "web",
      "x-real-ip": "203.0.113.7",
      ...init.headers,
    },
  });
}
const context = (...path: string[]) => ({ params: Promise.resolve({ path }) });

test.beforeEach(() => {
  process.env.BFF_SHARED_SECRET = "s".repeat(32);
  process.env.WEB_CLIENT_IP_HEADER = "x-real-ip";
  delete process.env.WEB_ORIGIN;
  redis.clear();
  calls = [];
  api = () => Response.json({});
  (globalThis as Record<string, unknown>).reownSessionRedis = {
    client: {
      isOpen: true,
      isReady: true,
      withCommandOptions: () => ({ sendCommand }),
    },
  };
  globalThis.fetch = async (input, init) => {
    const call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body ? Buffer.from(init.body as Uint8Array).toString() : "",
    };
    calls.push(call);
    return api(call);
  };
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

test("public reads carry the signed client identity", async () => {
  const products = (require("../../src/app/api/products/[[...path]]/route") as typeof import("../../src/app/api/products/[[...path]]/route"));
  const reviews = (require("../../src/app/api/reviews/[[...path]]/route") as typeof import("../../src/app/api/reviews/[[...path]]/route"));
  const images = (require("../../src/app/api/product-images/[id]/route") as typeof import("../../src/app/api/product-images/[id]/route"));
  await products.GET(request("/api/products"), context());
  await reviews.GET(request(`/api/reviews/users/${ID}`), context("users", ID));
  await images.GET(request(`/api/product-images/${ID}`), {
    params: Promise.resolve({ id: ID }),
  });
  expect(calls).toHaveLength(3);
  for (const call of calls)
    expect(call.headers.get("x-reown-bff-client")).toMatch(/^[a-f0-9]{64}$/);
});

test("server rendering signs uncached reads only", async () => {
  const server = (require("../../src/lib/products/server") as typeof import("../../src/lib/products/server"));
  api = () => Response.json({ items: [] });
  await server.fetchProductBySlug("item");
  await server.fetchProductPage(new URLSearchParams("q=a"), 30, true);
  await server.fetchProductPage(new URLSearchParams("sort=new"));
  await server.fetchSimilar(ID);
  expect(calls.map((call) => call.headers.has("x-reown-bff-client"))).toEqual([
    true,
    true,
    false,
    false,
  ]);
});

test("an order body survives a token refresh retry", async () => {
  await seedSession();
  const orders = (require("../../src/app/api/orders/[[...path]]/route") as typeof import("../../src/app/api/orders/[[...path]]/route"));
  api = (call) => {
    if (call.url.endsWith("/auth/refresh")) return refreshed();
    return call.headers.get("authorization") === "Bearer access-1"
      ? Response.json({}, { status: 401 })
      : Response.json({ ok: true }, { status: 201 });
  };
  const body = JSON.stringify({ productId: ID });
  const response = await orders.POST(
    request("/api/orders", { method: "POST", body }),
    context(),
  );
  expect(response.status).toBe(201);
  expect(calls.filter((c) => c.url.endsWith("/orders")).map((c) => c.body)).toEqual(
    [body, body],
  );
});

test("an oversized upload stops being read at the limit", async () => {
  await seedSession();
  const chat = (require("../../src/app/api/chat/[[...path]]/route") as typeof import("../../src/app/api/chat/[[...path]]/route"));
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === 64) return controller.close();
      pulled++;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
  });
  const response = await chat.POST(
    request("/api/chat/conversations", {
      method: "POST",
      body: stream,
      headers: { "content-type": "multipart/form-data; boundary=x" },
    }),
    context("conversations", ID, "messages", "image"),
  );
  expect(response.status).toBe(413);
  expect(pulled).toBeLessThan(10);
  expect(calls).toHaveLength(0);
});

test("a long non-ASCII chat message is still accepted", async () => {
  await seedSession();
  const chat = (require("../../src/app/api/chat/[[...path]]/route") as typeof import("../../src/app/api/chat/[[...path]]/route"));
  const body = JSON.stringify({ body: "ệ".repeat(4000) });
  const response = await chat.POST(
    request("/api/chat/conversations", { method: "POST", body }),
    context("conversations", ID, "messages"),
  );
  expect(response.status).toBe(200);
  expect(calls[0].body).toBe(body);
});

test("known order and account error codes reach the browser", async () => {
  await seedSession();
  const orders = (require("../../src/app/api/orders/[[...path]]/route") as typeof import("../../src/app/api/orders/[[...path]]/route"));
  for (const error of [
    "LISTING_LOCKED",
    "PRICE_CHANGED",
    "TOO_MANY_PENDING_ORDERS",
    "PRODUCT_RESERVED",
    "OPEN_ORDERS",
    "SOMETHING_ELSE",
  ]) {
    api = () =>
      Response.json(
        { error, currentPrice: 120000, message: "internal" },
        { status: 409 },
      );
    const response = await orders.POST(
      request("/api/orders", { method: "POST", body: "{}" }),
      context(),
    );
    expect(await response.json()).toEqual({
      errors: [],
      ...(error === "SOMETHING_ELSE" ? {} : { error }),
      ...(error === "PRICE_CHANGED" ? { currentPrice: 120000 } : {}),
    });
  }
});

test("account export is served as a private download", async () => {
  await seedSession();
  const route = (require("../../src/app/api/account/export/route") as typeof import("../../src/app/api/account/export/route"));
  api = () => Response.json({ profile: {} });
  const response = await route.GET(request("/api/account/export"));
  expect(response.status).toBe(200);
  expect(calls[0].url).toMatch(/\/api\/v1\/users\/me\/export$/);
  expect(response.headers.get("content-disposition")).toContain("attachment");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const foreign = await route.GET(
    request("/api/account/export", { headers: { "sec-fetch-site": "cross-site" } }),
  );
  expect(foreign.status).toBe(403);
});

test("account deletion ends the web session only when it succeeds", async () => {
  const key = await seedSession();
  const route = (require("../../src/app/api/v1/users/me/route") as typeof import("../../src/app/api/v1/users/me/route"));
  const remove = () =>
    route.DELETE(
      request("/api/v1/users/me", {
        method: "DELETE",
        body: JSON.stringify({ password: "secret" }),
      }),
    );
  api = () => Response.json({ error: "OPEN_ORDERS" }, { status: 409 });
  expect((await remove()).status).toBe(409);
  expect(redis.has(key)).toBe(true);
  api = () => new Response(null, { status: 204 });
  const response = await remove();
  expect(response.status).toBe(204);
  expect(calls.at(-1)).toMatchObject({
    method: "DELETE",
    body: JSON.stringify({ password: "secret" }),
  });
  expect(redis.has(key)).toBe(false);
  expect(response.headers.get("set-cookie")).toMatch(/reown_web_session=;/);
});

test("administrators can unlock a listing", async () => {
  await seedSession();
  const route = (require("../../src/app/api/admin/moderation/[[...path]]/route") as typeof import("../../src/app/api/admin/moderation/[[...path]]/route"));
  const response = await route.POST(
    request(`/api/admin/moderation/products/${ID}/unlock`, { method: "POST" }),
    context("products", ID, "unlock"),
  );
  expect(response.status).toBe(200);
  expect(calls[0].url).toMatch(
    new RegExp(`/api/v1/admin/moderation/products/${ID}/unlock$`),
  );
});

test("notification links stay on this site", async () => {
  const { safeHref } = (require("../../src/lib/notifications/client") as typeof import("../../src/lib/notifications/client"));
  expect(safeHref("/orders/1?tab=a#b")).toBe("/orders/1?tab=a#b");
  for (const href of [
    "//other.example",
    "/\\other.example",
    "/\t/other.example",
    "/..//other.example",
    "https://other.example",
    "orders",
    42,
  ])
    expect(safeHref(href)).toBeNull();
});

test("signing out removes saved listing drafts", async () => {
  const deleted: string[] = [];
  const scope = globalThis as Record<string, unknown>;
  scope.indexedDB = {
    deleteDatabase(name: string) {
      deleted.push(name);
      const result: { onsuccess?: () => void } = {};
      queueMicrotask(() => result.onsuccess?.());
      return result;
    },
  };
  const { authSession } = (require("../../src/lib/auth/session") as typeof import("../../src/lib/auth/session"));
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await authSession.logout();
  expect(deleted).toEqual(["reown-listing-drafts"]);
  delete scope.indexedDB;
});

test("a public deployment without client identity settings reports it", async () => {
  const { register } = (require("../../src/instrumentation") as typeof import("../../src/instrumentation"));
  const messages: string[] = [];
  const realError = console.error;
  console.error = (message: string) => void messages.push(message);
  const env = process.env as Record<string, string | undefined>;
  const previous = env.NODE_ENV;
  try {
    env.NODE_ENV = "production";
    delete env.BFF_SHARED_SECRET;
    env.WEB_ORIGIN = "http://localhost:3001";
    register();
    expect(messages).toHaveLength(0);
    env.WEB_ORIGIN = "https://shop.example";
    register();
    expect(messages.join()).toContain("BFF_SHARED_SECRET");
  } finally {
    env.NODE_ENV = previous;
    console.error = realError;
  }
});
