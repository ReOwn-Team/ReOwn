import { ServiceUnavailableException } from "@nestjs/common";

const DEFAULT_CONCURRENCY = 2;
const MAX_QUEUE = 16;

/** IMAGE_CONCURRENCY: max simultaneous image processing jobs (default 2). */
export function readImageConcurrency(
    raw = process.env.IMAGE_CONCURRENCY,
): number {
    const value = Number(raw?.trim());
    return Number.isInteger(value) && value >= 1 ? value : DEFAULT_CONCURRENCY;
}

/** FIFO limiter with a bounded queue; work beyond the bound gets a 503. */
export class ImageLimiter {
    private active = 0;
    private readonly waiters: Array<() => void> = [];

    constructor(
        private readonly limit: number,
        private readonly maxQueue = MAX_QUEUE,
    ) {}

    async run<T>(task: () => Promise<T>): Promise<T> {
        if (this.active < this.limit) this.active++;
        else if (this.waiters.length < this.maxQueue)
            await new Promise<void>((resolve) => this.waiters.push(resolve));
        else
            throw new ServiceUnavailableException(
                "Image processing is busy; try again shortly",
            );
        try {
            return await task();
        } finally {
            const next = this.waiters.shift();
            if (next) next(); // hand the slot over directly
            else this.active--;
        }
    }
}

let shared: ImageLimiter | undefined;

/** The one limiter every image feature of this process goes through. */
export function withImageSlot<T>(task: () => Promise<T>): Promise<T> {
    shared ??= new ImageLimiter(readImageConcurrency());
    return shared.run(task);
}
