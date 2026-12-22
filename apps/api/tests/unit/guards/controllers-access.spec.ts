import { describe, expect, it } from "@jest/globals";
import { RequestMethod } from "@nestjs/common";
import { GUARDS_METADATA, METHOD_METADATA } from "@nestjs/common/constants";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { AdminGuard } from "../../../src/inspection/admin.guard";
import { AccountController } from "../../../src/controllers/account.controller";
import { ChatController } from "../../../src/controllers/chat.controller";
import { FavoritesController } from "../../../src/controllers/favorites.controller";
import { AddressesController } from "../../../src/controllers/addresses.controller";
import { AdminOrderDisputesController, OrdersController } from "../../../src/controllers/orders.controller";
import { ReviewsController } from "../../../src/controllers/reviews.controller";
import { AdminModerationController, ModerationController } from "../../../src/controllers/moderation.controller";
import { KycAdminController, KycController } from "../../../src/controllers/kyc.controller";
import { ProductsController } from "../../../src/controllers/products.controller";

type Ctor = { prototype: Record<string, unknown> };
const guardsOf = (target: object): unknown[] =>
    Reflect.getMetadata(GUARDS_METADATA, target) ?? [];

function unguardedRoutes(controller: Ctor & { name: string }) {
    const classGuards = guardsOf(controller);
    return Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => name !== "constructor")
        .filter((name) => Reflect.getMetadata(METHOD_METADATA, controller.prototype[name] as object) !== undefined)
        .filter((name) => {
            const guards = [...classGuards, ...guardsOf(controller.prototype[name] as object)];
            return !guards.includes(AccessTokenGuard);
        })
        .map((name) => `${controller.name}.${name}`);
}

describe("controller access control", () => {
    it("every route of modules A-G (except anonymous reads) requires a valid access token", () => {
        const controllers = [
            AccountController, ChatController, FavoritesController, AddressesController,
            OrdersController, ReviewsController, ModerationController, KycController,
            AdminModerationController, AdminOrderDisputesController, KycAdminController,
        ];
        const open = controllers.flatMap((c) => unguardedRoutes(c as never));
        // Only the public reputation read is anonymous.
        expect(open).toEqual(["ReviewsController.forUser"]);
    });

    it("every non-GET product route requires a token", () => {
        const proto = ProductsController.prototype as unknown as Record<string, object>;
        const open = unguardedRoutes(ProductsController as never)
            .map((n) => n.split(".")[1])
            .filter((n) => Reflect.getMetadata(METHOD_METADATA, proto[n]) !== RequestMethod.GET);
        expect(open).toEqual([]);
    });

    it("admin controllers pair the token guard with AdminGuard", () => {
        for (const c of [AdminModerationController, AdminOrderDisputesController, KycAdminController]) {
            expect(guardsOf(c)).toEqual(expect.arrayContaining([AccessTokenGuard, AdminGuard]));
        }
    });
});
