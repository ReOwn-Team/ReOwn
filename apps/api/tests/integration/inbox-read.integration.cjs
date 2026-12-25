"use strict";
process.env.TZ = "UTC";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { withPostgres } = require("../helpers/disposable-postgres.cjs");
withPostgres(async ({ pool, url }) => {
    const { PrismaClient } = require("../../dist/generated/prisma/client");
    const { PrismaPg } = require("@prisma/adapter-pg");
    const { MarketplaceService } = require("../../dist/marketplace/marketplace.service");
    let queries=0;
    const db=new PrismaClient({adapter:new PrismaPg({connectionString:url}),log:[{emit:"event",level:"query"}]});
    db.$on("query",()=>queries++);
    try {
        const buyer=randomUUID(),seller=randomUUID(),outsider=randomUUID();
        for(const id of [buyer,seller,outsider])await pool.query("INSERT INTO users(id,display_name,email,phone,password_hash,phone_verified,email_verified,kyc_status,role,status) VALUES($1,'User',$2,$3,'test',0,0,0,'user','active')",[id,`${id}@example.com`,id]);
        const ids=[];
        for(let i=0;i<105;i++){
            const product=randomUUID(),conversation=randomUUID();ids.push(conversation);
            await pool.query("INSERT INTO products(id,seller_id,category_id,title,description,price,amount,condition,status,review_status,deleted_at) VALUES($1,$2,'00000000-0000-4000-8000-000000000101',$3,'private long description',100,1,'good',$4,'approved',$5)",[product,seller,`Item ${i}`,i===0?'hidden':i===1?'sold':'published',i===2?new Date():null]);
            await pool.query("INSERT INTO product_images(id,product_id,object_key,sort_order,mime_type,size_bytes) VALUES($1,$2,'private/object',0,'image/webp',1000)",[randomUUID(),product]);
            await pool.query("INSERT INTO marketplace_conversations(id,product_id,buyer_id,seller_id,created_at) VALUES($1,$2,$3,$4,'2026-01-01')",[conversation,product,buyer,seller]);
        }
        for(let i=0;i<105;i++)await pool.query("INSERT INTO marketplace_messages(id,conversation_id,sender_id,body,created_at) VALUES($1,$2,$3,$4,'2026-01-01')",[randomUUID(),ids[0],buyer,`Message ${i}`]);
        const service=new MarketplaceService(db);queries=0;
        const initial=await service.inbox(buyer,{limit:20});assert.equal(queries,1);assert.equal(initial.items.length,20);
        const seen=new Map();let before;
        do {const page=await service.inbox(buyer,{limit:20,before});for(const item of page.items)seen.set(item.id,item);before=page.nextBefore;}while(before);
        assert.equal(seen.size,105);
        for(const id of ids.slice(0,3))assert.equal(seen.get(id).product,null,'Unavailable product must not leak title/image');
        assert(seen.get(ids[3]).product.image.startsWith('/api/product-images/'));
        assert(!JSON.stringify([...seen.values()]).includes('private'));
        assert.deepEqual(await service.inbox(outsider,{limit:20}),{items:[],nextBefore:null});
        await assert.rejects(service.inbox(outsider,{limit:20,before:initial.items[0].id}),{status:404});
        const messages=new Set();before=undefined;
        do {const page=await service.messagesPage(buyer,ids[0],{limit:20,before});page.items.forEach(item=>messages.add(item.id));before=page.nextBefore;}while(before);
        assert.equal(messages.size,105);
        await assert.rejects(service.messagesPage(outsider,ids[0],{limit:20}),{status:404});
        const message=(await service.messagesPage(buyer,ids[0],{limit:1})).items[0];
        await assert.rejects(service.messagesPage(buyer,ids[1],{limit:20,before:message.id}),{status:404});
        assert.deepEqual(await service.ordersPage(buyer,{limit:20}),{items:[],nextBefore:null});
        console.log('PASS: inbox initial read = one SQL query; 105 conversations/messages traverse without duplicates; participant/cursor isolation; unavailable product context stays private');
    }finally{await db.$disconnect();}
}).catch(error=>{console.error(error);process.exitCode=1;});
