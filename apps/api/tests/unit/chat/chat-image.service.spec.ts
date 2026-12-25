import { ServiceUnavailableException } from "@nestjs/common";
import * as limiter from "../../../src/common/image-limiter";
import "reflect-metadata";
import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import sharp from "sharp";
import {
    CHAT_IMAGE_MAX_BYTES,
    CHAT_IMAGE_PREFIX,
    ChatImageService,
    sniffImage,
} from "../../../src/chat/chat-image.service";

const storage: any = {
    put: jest.fn(async (id: string, _bytes: Buffer, prefix = "products") => `r2:${prefix}/${id}.webp`),
    delete: jest.fn().mockResolvedValue(undefined),
    read: jest.fn(),
};
const service = new ChatImageService(storage);

async function jpegWithExif() {
    return sharp({
        create: { width: 64, height: 32, channels: 3, background: "#c33" },
    })
        .withExif({ IFD0: { Copyright: "secret-owner", ImageDescription: "home 10.77,106.7" } })
        .jpeg()
        .toBuffer();
}

describe("ChatImageService", () => {
    beforeEach(() => jest.clearAllMocks());

    it("detects the real format from magic bytes", async () => {
        expect(sniffImage(await jpegWithExif())).toBe("jpeg");
        expect(sniffImage(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#000" } }).png().toBuffer())).toBe("png");
        expect(sniffImage(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#000" } }).webp().toBuffer())).toBe("webp");
        expect(sniffImage(Buffer.from("GIF89a....."))).toBeNull();
        expect(sniffImage(Buffer.from("<svg onload=alert(1)></svg>"))).toBeNull();
        expect(sniffImage(Buffer.alloc(0))).toBeNull();
    });

    it("rejects non-images regardless of what the client claims", async () => {
        await expect(service.prepare(Buffer.from("<html>not an image</html>"))).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.prepare(Buffer.alloc(0))).rejects.toBeInstanceOf(BadRequestException);
        // Right magic bytes, corrupt body.
        const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 1)]);
        await expect(service.prepare(broken)).rejects.toBeInstanceOf(BadRequestException);
    });

    it("rejects files over the size limit before decoding", async () => {
        const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(CHAT_IMAGE_MAX_BYTES)]);
        await expect(service.prepare(big)).rejects.toBeInstanceOf(PayloadTooLargeException);
    });

    it("re-encodes to WebP and strips EXIF/GPS metadata", async () => {
        const input = await jpegWithExif();
        expect((await sharp(input).metadata()).exif).toBeDefined();
        const output = await service.prepare(input);
        const meta = await sharp(output).metadata();
        expect(meta.format).toBe("webp");
        expect(meta.exif).toBeUndefined();
        expect(output.toString("latin1")).not.toContain("secret-owner");
    });

    it("applies EXIF orientation before dropping it and caps the longest edge", async () => {
        const wide = await sharp({ create: { width: 3200, height: 100, channels: 3, background: "#369" } })
            .withMetadata({ orientation: 6 })
            .jpeg()
            .toBuffer();
        const meta = await sharp(await service.prepare(wide)).metadata();
        // Orientation 6 rotates 90deg: the long side becomes the height, then is capped to 1600.
        expect(meta.height).toBe(1600);
        expect(meta.width).toBe(50);
        expect(meta.orientation).toBeUndefined();
    });

    it("stores under the chat/ prefix (never products/) and can discard", async () => {
        const key = await service.store(await jpegWithExif());
        expect(key).toMatch(/^r2:chat\/[0-9a-f-]{36}\.webp$/);
        expect(storage.put).toHaveBeenCalledTimes(1);
        expect(storage.put.mock.calls[0][2]).toBe(CHAT_IMAGE_PREFIX);
        await expect(service.discard([key])).resolves.toBe(1);
        expect(storage.delete).toHaveBeenCalledWith(key);
    });

    it("discard is best-effort and reports how many objects went away", async () => {
        storage.delete.mockRejectedValueOnce(new Error("R2 down"));
        await expect(service.discard(["r2:chat/a.webp", "r2:chat/b.webp"])).resolves.toBe(1);
        expect(storage.delete).toHaveBeenCalledTimes(2);
    });
});

describe("ChatImageService under load", () => {
    it("reports a full image queue as 503, not as a broken image", async () => {
        jest.spyOn(limiter, "withImageSlot").mockRejectedValueOnce(
            new ServiceUnavailableException("busy"),
        );
        const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
        await expect(
            new ChatImageService({} as never).prepare(jpeg),
        ).rejects.toThrow(ServiceUnavailableException);
    });
});
