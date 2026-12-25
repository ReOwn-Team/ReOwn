import { ConflictException } from "@nestjs/common";
import { RENEW_EXTENSION_MS } from "../dtos/listing-management.dto";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_EXPIRY_DAYS = 60;

/** LISTING_EXPIRY_DAYS: how long a listing stays visible without renewal (default 60, 0 disables). */
export function listingExpiryDays(raw = process.env.LISTING_EXPIRY_DAYS): number {
    const text = raw?.trim();
    const value = Number(text);
    return text && Number.isInteger(value) && value >= 0
        ? value
        : DEFAULT_EXPIRY_DAYS;
}

/** Column values for a listing that an approval has just made visible. */
export function freshExpiry(now = new Date()): { expiresAt?: Date } {
    const days = listingExpiryDays();
    return days ? { expiresAt: new Date(now.getTime() + days * DAY_MS) } : {};
}

/** Showing a lapsed listing again counts as renewing it. */
export function renewIfLapsed(
    expiresAt: Date | null | undefined,
    now = new Date(),
): { expiresAt?: Date } {
    return expiresAt && expiresAt <= now
        ? { expiresAt: new Date(now.getTime() + RENEW_EXTENSION_MS) }
        : {};
}

export function assertUnlocked(row: { moderationLockedAt?: Date | null }): void {
    if (row.moderationLockedAt)
        throw new ConflictException({
            statusCode: 409,
            error: "LISTING_LOCKED",
            message: "Listing is locked until an administrator reviews it",
        });
}
