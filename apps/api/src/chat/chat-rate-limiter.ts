import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

export const SEND_PER_USER = { limit: 40, windowMs: 60_000 };
export const SEND_PER_CONVERSATION = { limit: 15, windowMs: 30_000 };

/**
 * In-memory fixed windows (per API process, like UserRateLimitGuard). Shared by
 * the HTTP and realtime paths because both send through ChatService.
 */
@Injectable()
export class ChatRateLimiter {
    private readonly windows = new Map<string, { count: number; resetAt: number }>();
    private lastPrune = 0;

    hit(key: string, limit: number, windowMs: number, now = Date.now()) {
        this.prune(now);
        const current = this.windows.get(key);
        if (!current || current.resetAt <= now) {
            this.windows.set(key, { count: 1, resetAt: now + windowMs });
            return;
        }
        if (current.count >= limit) {
            const error = new HttpException(
                "Bạn gửi tin quá nhanh, vui lòng thử lại sau",
                HttpStatus.TOO_MANY_REQUESTS,
            );
            (error as HttpException & { retryAfter?: number }).retryAfter =
                Math.max(1, Math.ceil((current.resetAt - now) / 1000));
            throw error;
        }
        current.count += 1;
    }

    private prune(now: number) {
        if (now - this.lastPrune < 60_000) return;
        this.lastPrune = now;
        for (const [key, value] of this.windows)
            if (value.resetAt <= now) this.windows.delete(key);
    }
}
