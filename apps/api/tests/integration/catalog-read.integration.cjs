"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { withPostgres } = require("../helpers/disposable-postgres.cjs");

withPostgres(async ({ pool, url }) => {
    process.env.DATABASE_URL = url;
    const { PrismaClient } = require("../../dist/generated/prisma/client");
    const { PrismaPg } = require("@prisma/adapter-pg");
    const { ProductsService } = require("../../dist/services/products.service");
    const { catalogQuerySchema } = require("../../dist/dtos/product-catalog.dto");
    let queries = 0;
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: "event", level: "query" }] });
    db.$on("query", () => queries++);
    try {
        const seller = randomUUID();
        await pool.query("INSERT INTO users (id,display_name,email,phone,password_hash,role,status,phone_verified,email_verified,kyc_status) VALUES ($1,'Seller',$2,$3,'test','user','active',0,0,0)", [seller, `${seller}@example.com`, seller]);
        const category = "00000000-0000-4000-8000-000000000101";
        for (let i = 0; i < 125; i++) {
            const id = randomUUID();
            await pool.query("INSERT INTO products (id,seller_id,category_id,title,description,known_defects,price,amount,condition,status,review_status,created_at,published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,1,'Dùng tốt',$8,'approved','2026-01-01','2026-01-01')", [id,seller,category,i === 0 ? "literal %_ laptop" : `Laptop ${i}`,"D".repeat(10000),"K".repeat(2000),100+i%5,i<121?"published":"hidden"]);
            for (let j=0;j<6;j++) await pool.query("INSERT INTO product_images (id,product_id,object_key,sort_order,mime_type,size_bytes) VALUES ($1,$2,'private/object',$3,'image/webp',1000)",[randomUUID(),id,j]);
        }
        const service = new ProductsService(db, {}, {});
        for (const sort of ["new","price_asc","price_desc"]) {
            const ids=[];let cursor;
            do {
                const before = queries;
                const page = await service.catalog(catalogQuerySchema.parse({ limit:"17",sort,...(cursor?{cursor}:{}) }));
                assert(page.items.length<=17);
                assert(queries-before<=5,`Query count must stay bounded: ${queries-before}`);
                for (const item of page.items) {
                    assert.equal(item.imageCount,6);
                    assert(!("description" in item));assert(!("knownDefects" in item));
                    assert(!JSON.stringify(item).includes("private/object"));
                    ids.push(item.id);
                }
                cursor=page.nextCursor;
            } while(cursor);
            assert.equal(ids.length,121);assert.equal(new Set(ids).size,121);
        }
        const literal=await service.catalog(catalogQuerySchema.parse({search:"%_"}));
        assert.equal(literal.items.length,1,"Search must treat SQL wildcard characters literally");
        const owned=await service.catalog(catalogQuerySchema.parse({limit:"50"}),seller);
        assert(owned.items.every(i=>i.image.url.startsWith(`/api/products/mine/`)));
        const other=await service.catalog(catalogQuerySchema.parse({}),randomUUID());assert.deepEqual(other,{items:[],nextCursor:null});
        const counts={};const bytes={};const latency={};
        for(const [name,read] of [["legacy100",()=>service.list()],["summary24",()=>service.catalog(catalogQuerySchema.parse({}))]]) {
            const samples=[];let result;
            await read();queries=0;
            for(let i=0;i<20;i++){const start=performance.now();result=await read();samples.push(performance.now()-start);}
            samples.sort((a,b)=>a-b);counts[name]=queries/20;bytes[name]=Buffer.byteLength(JSON.stringify(result));latency[name]={p50Ms:+samples[10].toFixed(2),p95Ms:+samples[18].toFixed(2)};
        }
        assert(bytes.summary24<bytes.legacy100/10);
        console.log(JSON.stringify({dataset:"125 products, 6 images each, 12KB detail text; local disposable PG; 20 sequential warm reads",queryCount:counts,jsonBytes:bytes,latency},null,2));
        console.log("PASS: catalog pagination, literal filtering, owner isolation, bounded SQL count and summary payload");
    } finally {await db.$disconnect();}
}).catch(error=>{console.error(error);process.exitCode=1;});
