import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
    PayloadTooLargeException,
    ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { ACTIVE_USER_STATUS, type UserProfile } from "../models/user.model";
import { PrismaService } from "../prisma/prisma.service";
import { ProductStorageService } from "../storage/product-storage.service";
import { UsersService } from "./users.service";

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const managedKey = /^(?:local:avatars\/|r2:[a-zA-Z0-9/_-]+\/avatars\/)[a-f0-9-]{36}\.webp$/;

@Injectable()
export class AvatarService {
    private readonly logger = new Logger(AvatarService.name);
    private activeDecodes = 0;

    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: ProductStorageService,
        private readonly users: UsersService,
    ) {}

    private async normalize(bytes: Buffer): Promise<Buffer> {
        if (!bytes.length) throw new BadRequestException("Invalid avatar size");
        if (bytes.length > AVATAR_MAX_BYTES)
            throw new PayloadTooLargeException("Avatar exceeds 5 MiB");
        const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const webp = bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
        if (!jpeg && !png && !webp)
            throw new BadRequestException("Invalid or unsupported avatar image");
        if (this.activeDecodes >= 4)
            throw new ServiceUnavailableException("Avatar processing is busy; retry later");
        this.activeDecodes++;
        try {
            const image = sharp(bytes, { limitInputPixels: 40_000_000, animated: false, failOn: "warning" });
            const info = await image.metadata();
            if (!['jpeg', 'png', 'webp'].includes(info.format ?? '') || (info.pages ?? 1) > 1)
                throw new Error("Unsupported image");
            return await image.rotate().resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
        } catch {
            throw new BadRequestException("Invalid or unsupported avatar image");
        } finally {
            this.activeDecodes--;
        }
    }

    private async cleanup(key: string) {
        try {
            await this.storage.delete(key);
        } catch {
            this.logger.warn(`Avatar cleanup failed for ${key}`);
        }
    }

    async update(user: UserProfile, file?: Express.Multer.File): Promise<UserProfile> {
        if (!file?.buffer) throw new BadRequestException("One avatar file is required");
        const bytes = await this.normalize(file.buffer);
        const key = await this.storage.put(randomUUID(), bytes, "avatars");
        let result: { count: number };
        try {
            result = await this.prisma.user.updateMany({
                where: { id: user.id, status: ACTIVE_USER_STATUS, avatarKey: user.avatarKey },
                data: { avatarKey: key },
            });
        } catch (error) {
            // A failed database response can be ambiguous: the write may have committed.
            this.logger.warn(`Avatar database update failed; object may require reconciliation: ${key}`);
            throw error;
        }
        if (result.count !== 1) {
            await this.cleanup(key);
            throw new ConflictException("Avatar or account changed; retry");
        }
        if (user.avatarKey && managedKey.test(user.avatarKey)) await this.cleanup(user.avatarKey);
        return this.users.findActiveProfile(user.id);
    }

    async read(user: UserProfile): Promise<Buffer> {
        if (!user.avatarKey || !managedKey.test(user.avatarKey)) throw new NotFoundException("Avatar not found");
        try {
            return await this.storage.read(user.avatarKey);
        } catch (error) {
            if (!(error instanceof NotFoundException)) throw error;
            const current = await this.users.findActiveProfile(user.id);
            if (!current.avatarKey || current.avatarKey === user.avatarKey || !managedKey.test(current.avatarKey)) throw error;
            return this.storage.read(current.avatarKey);
        }
    }
}
