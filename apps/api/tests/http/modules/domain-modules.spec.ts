import "reflect-metadata";
import { describe, expect, it } from "@jest/globals";
import { Test } from "@nestjs/testing";
import { AppModule } from "../../../src/app.module";
import { CreditModule } from "../../../src/credit/credit.module";
import { MarketplaceModule } from "../../../src/marketplace/marketplace.module";
import { MarketplaceController } from "../../../src/marketplace/marketplace.controller";
import { MarketplaceService } from "../../../src/marketplace/marketplace.service";
import { UsersModule } from "../../../src/modules/users.module";
import { ProductsModule } from "../../../src/modules/products.module";
import { PrismaService } from "../../../src/prisma/prisma.service";
import { ProductStorageService } from "../../../src/storage/product-storage.service";
import { StorageModule } from "../../../src/storage/storage.module";
import { AccessTokenProvider } from "../../../src/providers/access-token.provider";

describe("domain module boundaries", () => {

    it("registers marketplace independently of credit", () => {
        const imports = Reflect.getMetadata("imports", AppModule) as unknown[];
        expect(imports).toEqual(expect.arrayContaining([CreditModule, MarketplaceModule]));
        expect(Reflect.getMetadata("controllers", MarketplaceModule)).toEqual([MarketplaceController]);
        expect(Reflect.getMetadata("providers", MarketplaceModule)).toEqual([MarketplaceService]);
        expect(Reflect.getMetadata("controllers", CreditModule)).not.toContain(MarketplaceController);
        expect(Reflect.getMetadata("providers", CreditModule)).not.toContain(MarketplaceService);
    });

    it("shares one storage instance between product and user features", async () => {
        const module = await Test.createTestingModule({ imports: [UsersModule, ProductsModule] })
            .overrideProvider(PrismaService).useValue({})
            .overrideProvider(AccessTokenProvider).useValue({})
            .compile();
        try {
            const instances = [...module.get(ProductStorageService, { each: true })];
            expect(instances).toHaveLength(1);
            expect(module.select(StorageModule).get(ProductStorageService, { strict: true })).toBe(instances[0]);
            for (const feature of [UsersModule, ProductsModule]) {
                expect(Reflect.getMetadata("imports", feature)).toContain(StorageModule);
                expect(Reflect.getMetadata("providers", feature)).not.toContain(ProductStorageService);
            }
        } finally {
            await module.close();
        }
    });
});
