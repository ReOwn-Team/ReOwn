import {
    BadRequestException,
    Injectable,
    PayloadTooLargeException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { withImageSlot } from "../common/image-limiter";
import { ProductStorageService } from "../storage/product-storage.service";

export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** R2 key prefix for chat photos, kept apart from public listing photos. */
export const CHAT_IMAGE_PREFIX = "chat";
const MAX_PIXELS = 40_000_000;
const MAX_EDGE = 1600;

export type ChatImageKind = "jpeg" | "png" | "webp";

/** Identify the real format from magic bytes; the client-declared MIME is never trusted. */
export function sniffImage(buffer: Buffer): ChatImageKind | null {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
        return "jpeg";
    if (
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    )
        return "png";
    if (
        buffer.length >= 12 &&
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP"
    )
        return "webp";
    return null;
}

/**
 * Chat photo pipeline: size limit, magic-byte check, decode with a pixel cap,
 * apply EXIF orientation, then re-encode as WebP. Re-encoding drops all
 * metadata (EXIF/GPS/ICC) because sharp keeps none unless asked to. Objects
 * are written with the existing storage service (R2, or local in tests) but
 * under their own `chat/` prefix, never `products/`.
 */
@Injectable()
export class ChatImageService {
    constructor(private readonly storage: ProductStorageService) {}

    async prepare(buffer: Buffer): Promise<Buffer> {
        if (buffer.length === 0) throw new BadRequestException("Ảnh trống");
        if (buffer.length > CHAT_IMAGE_MAX_BYTES)
            throw new PayloadTooLargeException("Ảnh vượt quá 5 MB");
        if (!sniffImage(buffer))
            throw new BadRequestException("Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP");
        // Outside the try so a busy server stays a 503, not an invalid image.
        return withImageSlot(async () => {
            try {
                return await sharp(buffer, {
                    limitInputPixels: MAX_PIXELS,
                    failOn: "error",
                })
                    .rotate()
                    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
                    .webp({ quality: 82 })
                    .toBuffer();
            } catch {
                throw new BadRequestException("Ảnh không hợp lệ hoặc bị hỏng");
            }
        });
    }

    /** Validates, strips metadata and stores. Returns the storage key. */
    async store(buffer: Buffer): Promise<string> {
        const bytes = await this.prepare(buffer);
        return this.storage.put(randomUUID(), bytes, CHAT_IMAGE_PREFIX);
    }

    read(key: string) {
        return this.storage.read(key);
    }

    /** Best-effort delete; returns how many objects were removed. */
    async discard(keys: string[]): Promise<number> {
        const results = await Promise.allSettled(
            keys.map((key) => this.storage.delete(key)),
        );
        return results.filter((r) => r.status === "fulfilled").length;
    }
}
