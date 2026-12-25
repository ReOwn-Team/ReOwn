import {
    Injectable,
    Logger,
    NotFoundException,
    OnModuleDestroy,
    ServiceUnavailableException,
} from "@nestjs/common";
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
let warnedSharedBucket = false;

@Injectable()
export class ProductStorageService implements OnModuleDestroy {
    private client?: S3Client;
    private configuration?: { bucket: string; prefix: string };
    private directory() {
        return resolve(
            process.env.PRODUCT_UPLOAD_DIR ?? ".data/product-images",
        );
    }
    private local() {
        return (
            process.env.PRODUCT_STORAGE_DRIVER === "local" &&
            process.env.NODE_ENV === "test"
        );
    }
    private r2() {
        if (this.client && this.configuration)
            return { client: this.client, ...this.configuration };
        const account = process.env.R2_ACCOUNT_ID;
        const bucket = process.env.R2_BUCKET;
        const accessKeyId = process.env.R2_ACCESS_KEY_ID;
        const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
        const prefix =
            (process.env.R2_KEY_PREFIX ?? "products").replace(/\/+$/, "") + "/";
        const endpoint =
            process.env.R2_ENDPOINT ??
            `https://${account}.r2.cloudflarestorage.com`;
        let allowedEndpoint = false;
        try {
            const url = new URL(endpoint);
            allowedEndpoint =
                url.protocol === "https:" &&
                url.hostname === `${account}.r2.cloudflarestorage.com` &&
                url.pathname === "/" &&
                !url.search &&
                !url.username &&
                !url.password;
            if (
                process.env.NODE_ENV === "test" &&
                ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
                url.protocol === "http:" &&
                url.pathname === "/"
            )
                allowedEndpoint = true;
        } catch {
            /* Validate configuration without exposing credentials. */
        }
        if (
            !account ||
            !/^[a-f0-9]{32}$/i.test(account) ||
            !bucket ||
            !BUCKET_NAME.test(bucket) ||
            !accessKeyId ||
            !secretAccessKey ||
            !/^[a-zA-Z0-9/_-]{1,160}\/$/.test(prefix) ||
            !allowedEndpoint
        )
            throw new ServiceUnavailableException(
                "R2 image storage is not configured",
            );
        this.client = new S3Client({
            region: "auto",
            endpoint,
            forcePathStyle: true,
            credentials: { accessKeyId, secretAccessKey },
            maxAttempts: 2,
            requestChecksumCalculation: "WHEN_REQUIRED",
            responseChecksumValidation: "WHEN_REQUIRED",
        });
        this.configuration = { bucket, prefix };
        return { client: this.client, ...this.configuration };
    }
    /**
     * Stores a re-encoded WebP. `keyPrefix` overrides R2_KEY_PREFIX for other
     * features sharing the bucket (chat photos live under `chat/`), so they
     * can get their own lifecycle and access rules.
     */
    async put(id: string, bytes: Buffer, keyPrefix?: string): Promise<string> {
        if (!/^[a-f0-9-]{36}$/i.test(id))
            throw new Error("Invalid image identifier");
        const override =
            keyPrefix === undefined
                ? undefined
                : keyPrefix.replace(/\/+$/, "") + "/";
        if (override !== undefined && !/^[a-zA-Z0-9_-][a-zA-Z0-9/_-]{0,159}\/$/.test(override))
            throw new Error("Invalid key prefix");
        if (this.local()) {
            await mkdir(this.directory(), { recursive: true });
            await writeFile(resolve(this.directory(), `${id}.webp`), bytes, {
                flag: "wx",
                mode: 0o600,
            });
            return `local:${id}.webp`;
        }
        const { client, bucket, prefix } = this.r2();
        const key = `${override ?? prefix}${id}.webp`;
        try {
            await client.send(
                new PutObjectCommand({
                    Bucket: bucket,
                    Key: key,
                    Body: bytes,
                    ContentType: "image/webp",
                    CacheControl: "public, max-age=3600",
                }),
                { abortSignal: AbortSignal.timeout(10000) },
            );
            return `r2:${key}`;
        } catch {
            // A lost PUT response may still have created the object. It cannot
            // be referenced by a product yet, so best-effort cleanup is safe.
            await client
                .send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
                    abortSignal: AbortSignal.timeout(10000),
                })
                .catch(() => {});
            throw new ServiceUnavailableException(
                "Cannot upload product photo to R2",
            );
        }
    }
    private privateBucket(): string {
        const bucket = process.env.R2_PRIVATE_BUCKET;
        if (!bucket || !BUCKET_NAME.test(bucket))
            throw new ServiceUnavailableException(
                "R2 private storage is not configured",
            );
        return bucket;
    }
    /**
     * A new random key for an original upload, unrelated to any public image
     * id. `r2p:` keys live in R2_PRIVATE_BUCKET when it is configured.
     */
    originalKey(): string {
        const id = randomUUID();
        if (this.local()) return `local:${id}.bin`;
        const { prefix } = this.r2();
        if (process.env.R2_PRIVATE_BUCKET) {
            this.privateBucket();
            return `r2p:${prefix}originals/${id}.bin`;
        }
        if (process.env.NODE_ENV === "production" && !warnedSharedBucket) {
            warnedSharedBucket = true;
            new Logger(ProductStorageService.name).warn(
                "R2_PRIVATE_BUCKET is not set; originals share the photo bucket",
            );
        }
        return `r2:${prefix}originals/${id}.bin`;
    }
    /** `originalKey` must come from originalKey(). */
    async putOriginal(originalKey: string, bytes: Buffer): Promise<string> {
        if (this.local()) {
            const id = this.legacyKey(originalKey).replace(/\.bin$/, "");
            await mkdir(this.directory(), { recursive: true });
            await writeFile(resolve(this.directory(), `${id}.bin`), bytes, {
                flag: "wx",
                mode: 0o600,
            });
            return `local:${id}.bin`;
        }
        const { client, bucket, key } = this.target(originalKey);
        try {
            await client.send(
                new PutObjectCommand({
                    Bucket: bucket,
                    Key: key,
                    Body: bytes,
                    ContentType: "application/octet-stream",
                    CacheControl: "private, no-store",
                }),
                { abortSignal: AbortSignal.timeout(10000) },
            );
        } catch {
            await client
                .send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
                    abortSignal: AbortSignal.timeout(10000),
                })
                .catch(() => {});
            throw new ServiceUnavailableException(
                "Cannot store original photo",
            );
        }
        return originalKey;
    }
    private remote(key: string) {
        return key.startsWith("r2:") || key.startsWith("r2p:");
    }
    private target(stored: string) {
        const match =
            /^(r2p?):([a-zA-Z0-9/_-]+\/[a-f0-9-]{36}\.(?:webp|bin))$/.exec(
                stored,
            );
        if (!match) throw new NotFoundException();
        const { client, bucket } = this.r2();
        return {
            client,
            bucket: match[1] === "r2p" ? this.privateBucket() : bucket,
            key: match[2],
        };
    }
    private legacyKey(key: string) {
        const filename = key.replace(/^local:/, "");
        if (!/^[a-f0-9-]{36}\.(?:webp|bin)$/.test(filename))
            throw new NotFoundException();
        return filename;
    }
    async read(key: string): Promise<Buffer> {
        if (!this.remote(key)) {
            try {
                return await readFile(
                    resolve(this.directory(), this.legacyKey(key)),
                );
            } catch (error) {
                if (
                    error instanceof NotFoundException ||
                    (error as NodeJS.ErrnoException).code === "ENOENT"
                )
                    throw new NotFoundException();
                throw new ServiceUnavailableException(
                    "Cannot read legacy product photo",
                );
            }
        }
        const { client, bucket, key: objectKey } = this.target(key);
        try {
            const result = await client.send(
                new GetObjectCommand({ Bucket: bucket, Key: objectKey }),
                { abortSignal: AbortSignal.timeout(10000) },
            );
            if (!result.Body) throw new NotFoundException();
            return Buffer.from(await result.Body.transformToByteArray());
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                (error as { name?: string }).name === "NoSuchKey" ||
                (error as { $metadata?: { httpStatusCode?: number } }).$metadata
                    ?.httpStatusCode === 404
            )
                throw new NotFoundException();
            throw new ServiceUnavailableException(
                "Cannot read product photo from R2",
            );
        }
    }
    async delete(key: string) {
        if (!this.remote(key)) {
            try {
                await unlink(resolve(this.directory(), this.legacyKey(key)));
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                    throw error;
            }
            return;
        }
        const { client, bucket, key: objectKey } = this.target(key);
        try {
            await client.send(
                new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }),
                { abortSignal: AbortSignal.timeout(10000) },
            );
        } catch {
            throw new ServiceUnavailableException(
                "Cannot delete product photo from R2",
            );
        }
    }
    onModuleDestroy() {
        this.client?.destroy();
    }
}
