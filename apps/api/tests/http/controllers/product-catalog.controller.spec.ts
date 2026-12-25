import "reflect-metadata";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { AddressInfo } from "node:net";
import { ProductsController } from "../../../src/controllers/products.controller";
import { ProductsService } from "../../../src/services/products.service";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { configureHttp } from "../../../src/config/http.config";
import { AuthCookieProvider } from "../../../src/providers/auth-cookie.provider";

describe("catalog HTTP contract", () => {
    let app: INestApplication;
    let base: string;
    const catalog = jest.fn().mockResolvedValue({ items: [], nextCursor: null });
    const get = jest.fn().mockResolvedValue({ id: "legacy-detail" });
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ProductsController],
            providers: [
                { provide: ProductsService, useValue: { catalog, get } },
                { provide: AuthCookieProvider, useValue: { clientOrigin: "http://localhost:3001" } },
            ],
        }).overrideGuard(AccessTokenGuard).useValue({ canActivate: () => false }).compile();
        app = module.createNestApplication({ logger: false });
        configureHttp(app);
        await app.listen(0, "127.0.0.1");
        base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/products`;
    });
    afterAll(async () => { await app?.close(); });
    it("routes catalog before :id and validates bounded parameters", async () => {
        const response = await fetch(`${base}/catalog?limit=2&maxPrice=500000&sort=price_asc`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ items: [], nextCursor: null });
        expect(catalog).toHaveBeenLastCalledWith({ limit: 2, maxPrice: 500000, sort: "price_asc" });
        expect(get).not.toHaveBeenCalled();
    });
    it.each(["limit=51", "limit=1&limit=2", "extra=1", "maxPrice=-1"])("rejects %s", async query => {
        expect((await fetch(`${base}/catalog?${query}`)).status).toBe(400);
    });
    it("keeps owner summaries behind authentication", async () => {
        expect((await fetch(`${base}/mine/catalog`)).status).toBe(403);
    });
});
