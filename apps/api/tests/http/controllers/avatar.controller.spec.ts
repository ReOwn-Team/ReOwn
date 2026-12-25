import { NotFoundException, ServiceUnavailableException, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { configureHttp } from "../../../src/config/http.config";
import { AvatarController } from "../../../src/controllers/avatar.controller";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { PrismaService } from "../../../src/prisma/prisma.service";
import { AccessTokenProvider } from "../../../src/providers/access-token.provider";
import { AuthCookieProvider } from "../../../src/providers/auth-cookie.provider";
import { AVATAR_MAX_BYTES, AvatarService } from "../../../src/services/avatar.service";
import { SessionsService } from "../../../src/services/sessions.service";
import { UsersService } from "../../../src/services/users.service";
import { ProductStorageService } from "../../../src/storage/product-storage.service";

const id = "f47221b7-a23b-44bb-9c42-cfc153728910";
const baseProfile = { id, displayName: "Alice", avatarKey: null as string | null, email: "alice@example.com", phone: "+84901234567", emailVerified: 1, phoneVerified: 0, kycStatus: 0, role: "user", status: "active" };

describe("avatar endpoint", () => {
    let app: INestApplication;
    let url: string;
    let profile = { ...baseProfile };
    const objects = new Map<string, Buffer>();
    const tokens = { verify: jest.fn<AccessTokenProvider["verify"]>() };
    const sessions = { assertActive: jest.fn<SessionsService["assertActive"]>() };
    const users = { findActiveProfile: jest.fn<UsersService["findActiveProfile"]>() };
    const updateMany = jest.fn<(args: { where: { id: string; status: string; avatarKey: string | null }; data: { avatarKey: string } }) => Promise<{ count: number }>>();
    const storage = {
        put: jest.fn<ProductStorageService["put"]>(),
        read: jest.fn<ProductStorageService["read"]>(),
        delete: jest.fn<ProductStorageService["delete"]>(),
    };
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [AvatarController],
            providers: [AvatarService, AccessTokenGuard, AuthCookieProvider,
                { provide: PrismaService, useValue: { user: { updateMany } } },
                { provide: ProductStorageService, useValue: storage },
                { provide: UsersService, useValue: users },
                { provide: SessionsService, useValue: sessions },
                { provide: AccessTokenProvider, useValue: tokens }],
        }).compile();
        app = module.createNestApplication({ logger: false });
        configureHttp(app);
        await app.listen(0, "127.0.0.1");
        url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/users/me/avatar`;
    });
    afterAll(async () => { await app.close(); });
    beforeEach(() => {
        jest.resetAllMocks();
        profile = { ...baseProfile };
        objects.clear();
        tokens.verify.mockReturnValue({ userId: id, familyId: id });
        sessions.assertActive.mockResolvedValue(undefined);
        users.findActiveProfile.mockImplementation(async () => ({ ...profile }));
        updateMany.mockImplementation(async ({ where, data }) => {
            if (where.id !== profile.id || where.status !== profile.status || where.avatarKey !== profile.avatarKey) return { count: 0 };
            profile.avatarKey = data.avatarKey;
            return { count: 1 };
        });
        storage.put.mockImplementation(async (imageId, bytes) => {
            const key = `r2:products/avatars/${imageId}.webp`;
            objects.set(key, bytes);
            return key;
        });
        storage.read.mockImplementation(async (key) => objects.get(key)!);
        storage.delete.mockImplementation(async (key) => { objects.delete(key); });
    });
    const auth = { Authorization: "Bearer token" };
    async function upload(bytes: Buffer, field = "file") {
        const form = new FormData();
        form.append(field, new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "avatar.jpg");
        return fetch(url, { method: "PUT", headers: auth, body: form });
    }
    async function png() {
        return sharp({ create: { width: 700, height: 600, channels: 3, background: "red" } }).png().withMetadata().toBuffer();
    }
    it("requires a bearer token and an active session", async () => {
        expect((await fetch(url)).status).toBe(401);
        expect((await fetch(url, { method: "PUT" })).status).toBe(401);
        users.findActiveProfile.mockRejectedValueOnce(new (await import("@nestjs/common")).UnauthorizedException());
        expect((await fetch(url, { headers: auth })).status).toBe(401);
    });
    it("normalizes and replaces only the caller's avatar and serves private WebP", async () => {
        const first = await upload(await png());
        expect(first.status).toBe(200);
        const body = await first.json() as typeof profile;
        expect(body.avatarKey).toMatch(/^r2:products\/avatars\//);
        const image = await fetch(url, { headers: auth });
        expect(image.status).toBe(200);
        expect(image.headers.get("content-type")).toContain("image/webp");
        expect(image.headers.get("cache-control")).toBe("private, no-store");
        expect(image.headers.get("x-content-type-options")).toBe("nosniff");
        const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
        expect(metadata.format).toBe("webp");
        expect(metadata.width).toBe(512);
        expect(metadata.exif).toBeUndefined();
        expect(updateMany.mock.calls[0][0].where).toEqual({ id, status: "active", avatarKey: null });
        expect((await upload(await png())).status).toBe(200);
        expect(storage.delete).toHaveBeenCalledWith(body.avatarKey!);
        expect(objects.size).toBe(1);
    });
    it("rejects missing, malformed, unexpected, and oversized uploads", async () => {
        expect((await fetch(url, { method: "PUT", headers: auth, body: new FormData() })).status).toBe(400);
        expect((await upload(Buffer.from("not an image"))).status).toBe(400);
        expect((await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'))).status).toBe(400);
        expect((await upload(Buffer.from([0xff, 0xd8, 0xff, 0x00]))).status).toBe(400);
        const animated = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), {
            raw: { width: 1, height: 2, channels: 3, pageHeight: 1 },
        }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
        expect((await upload(animated)).status).toBe(400);
        expect((await upload(await png(), "other")).status).toBe(400);
        expect((await upload(Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(413);
        expect(storage.put).not.toHaveBeenCalled();
    });
    it("accepts valid images at the 5 MiB limit and rejects one byte above it", async () => {
        const image = await png();
        const crcTable = Array.from({ length: 256 }, (_, n) => {
            let crc = n;
            for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
            return crc >>> 0;
        });
        const sized = (length: number) => {
            const dataLength = length - image.length - 12;
            const chunk = Buffer.alloc(dataLength + 12);
            chunk.writeUInt32BE(dataLength, 0);
            chunk.write("raNd", 4, "ascii");
            let crc = 0xffffffff;
            for (let i = 4; i < chunk.length - 4; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
            chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
            return Buffer.concat([image.subarray(0, -12), chunk, image.subarray(-12)]);
        };
        expect((await upload(sized(AVATAR_MAX_BYTES - 1))).status).toBe(200);
        expect((await upload(sized(AVATAR_MAX_BYTES))).status).toBe(200);
        expect((await upload(sized(AVATAR_MAX_BYTES + 1))).status).toBe(413);
        expect((await upload(sized(AVATAR_MAX_BYTES + 2))).status).toBe(413);
        expect(storage.put).toHaveBeenCalledTimes(2);
    });
    it("retries a missing stale avatar once using the refreshed active profile", async () => {
        const oldKey = "r2:products/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
        const newKey = "r2:products/avatars/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp";
        profile.avatarKey = oldKey;
        const bytes = Buffer.from("new avatar");
        storage.read.mockImplementation(async (key) => {
            if (key === oldKey) {
                profile.avatarKey = newKey;
                throw new NotFoundException();
            }
            return bytes;
        });
        const response = await fetch(url, { headers: auth });
        expect(response.status).toBe(200);
        expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
        expect(storage.read.mock.calls.map(([key]) => key)).toEqual([oldKey, newKey]);
        expect(users.findActiveProfile).toHaveBeenCalledTimes(2);
    });
    it("does not retry an unchanged, invalid, or repeatedly missing avatar", async () => {
        const oldKey = "r2:products/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
        const newKey = "r2:products/avatars/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp";
        profile.avatarKey = oldKey;
        storage.read.mockRejectedValue(new NotFoundException());
        expect((await fetch(url, { headers: auth })).status).toBe(404);
        expect(storage.read).toHaveBeenCalledTimes(1);
        storage.read.mockClear();
        storage.read.mockImplementationOnce(async () => { profile.avatarKey = "https://example.com/legacy"; throw new NotFoundException(); });
        expect((await fetch(url, { headers: auth })).status).toBe(404);
        expect(storage.read).toHaveBeenCalledTimes(1);
        profile.avatarKey = oldKey;
        storage.read.mockClear();
        storage.read.mockImplementationOnce(async () => { profile.avatarKey = newKey; throw new NotFoundException(); });
        expect((await fetch(url, { headers: auth })).status).toBe(404);
        expect(storage.read).toHaveBeenCalledTimes(2);
    });
    it("rechecks that the account is active before retrying a missing avatar", async () => {
        profile.avatarKey = "r2:products/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
        storage.read.mockRejectedValue(new NotFoundException());
        users.findActiveProfile.mockResolvedValueOnce({ ...profile });
        users.findActiveProfile.mockRejectedValueOnce(new (await import("@nestjs/common")).UnauthorizedException());
        expect((await fetch(url, { headers: auth })).status).toBe(401);
        expect(storage.read).toHaveBeenCalledTimes(1);
    });
    it("does not retry storage outages as if the avatar were missing", async () => {
        profile.avatarKey = "r2:products/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
        storage.read.mockRejectedValue(new ServiceUnavailableException());
        expect((await fetch(url, { headers: auth })).status).toBe(503);
        expect(storage.read).toHaveBeenCalledTimes(1);
        expect(users.findActiveProfile).toHaveBeenCalledTimes(1);
    });
    it("allows only one of two concurrent changes based on the same avatar", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let count = 0;
        storage.put.mockImplementation(async (imageId, bytes) => {
            const key = `r2:products/avatars/${imageId}.webp`;
            objects.set(key, bytes);
            if (++count === 2) release();
            await gate;
            return key;
        });
        const image = await png();
        const responses = await Promise.all([upload(image), upload(image)]);
        expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
        expect(objects.size).toBe(1);
        expect(objects.has(profile.avatarKey!)).toBe(true);
    });
    it("leaves the existing avatar unchanged if storage fails", async () => {
        profile.avatarKey = "https://example.com/old-avatar.webp";
        storage.put.mockRejectedValueOnce(new (await import("@nestjs/common")).ServiceUnavailableException());
        expect((await upload(await png())).status).toBe(503);
        expect(profile.avatarKey).toBe("https://example.com/old-avatar.webp");
        expect(updateMany).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
    });
    it("preserves legacy values and does not retrieve or delete arbitrary old keys", async () => {
        profile.avatarKey = "https://example.com/old-avatar.webp";
        expect((await fetch(url, { headers: auth })).status).toBe(404);
        expect(storage.read).not.toHaveBeenCalled();
        expect((await upload(await png())).status).toBe(200);
        expect(storage.delete).not.toHaveBeenCalled();
    });
    it("keeps the new avatar usable if deleting the old object fails", async () => {
        profile.avatarKey = "r2:products/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
        storage.delete.mockRejectedValueOnce(new ServiceUnavailableException());
        expect((await upload(await png())).status).toBe(200);
        expect(objects.has(profile.avatarKey!)).toBe(true);
        expect((await fetch(url, { headers: auth })).status).toBe(200);
    });
    it("cleans an uncommitted object on conflict, but preserves it after an ambiguous database error", async () => {
        updateMany.mockResolvedValueOnce({ count: 0 });
        expect((await upload(await png())).status).toBe(409);
        expect(objects.size).toBe(0);
        updateMany.mockRejectedValueOnce(new Error("database unavailable"));
        expect((await upload(await png())).status).toBe(500);
        expect(objects.size).toBe(1);
    });
});
