import {
    Injectable,
    Logger,
    type OnModuleDestroy,
    type OnModuleInit,
} from "@nestjs/common";
import { OrdersService } from "../services/orders.service";

const INTERVAL_MS = 5 * 60 * 1000;

/** Frees listings held by pending orders whose reservation lapsed. */
@Injectable()
export class ExpiredReservationsJob implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ExpiredReservationsJob.name);
    private timer?: ReturnType<typeof setInterval>;

    constructor(private readonly orders: OrdersService) {}

    onModuleInit() {
        if (process.env.NODE_ENV === "test") return;
        const tick = () =>
            void this.orders
                .releaseAllExpired()
                .catch(() =>
                    this.logger.warn("Reservation cleanup failed; will retry"),
                );
        this.timer = setInterval(tick, INTERVAL_MS);
        this.timer.unref();
        tick();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }
}
