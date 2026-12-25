"use strict";
process.env.TZ="UTC";
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {withPostgres}=require('../helpers/disposable-postgres.cjs');
withPostgres(async({pool,url})=>{
    const {PrismaClient}=require('../../dist/generated/prisma/client');
    const {PrismaPg}=require('@prisma/adapter-pg');
    const {CreditService}=require('../../dist/credit/credit.service');
    const db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
    const orderIds = [];
    try{
        const buyer=randomUUID(),seller=randomUUID(),other=randomUUID();
        for(const id of [buyer,seller,other])await pool.query("INSERT INTO users(id,display_name,email,phone,password_hash,phone_verified,email_verified,kyc_status,role,status) VALUES($1,'User',$2,$3,'test',0,0,0,'user','active')",[id,`${id}@example.com`,id]);
        const service=new CreditService(db);
        await service.setLimit(seller,buyer,100000,0);
        const planIds=[];
        for(let i=0;i<105;i++){
            const id=randomUUID();
            await pool.query("INSERT INTO products(id,seller_id,category_id,title,description,price,amount,condition,status,review_status,fulfillment_methods) VALUES($1,$2,'00000000-0000-4000-8000-000000000101','Product','private description',100,1,'good','published','approved',ARRAY['shipping'])",[id,seller]);
            const version=(await db.product.findUnique({where:{id},select:{purchaseVersion:true}})).purchaseVersion;
            const result=await service.purchase(buyer,{productId:id,expectedPrice:100,expectedPurchaseVersion:version,idempotencyKey:randomUUID(),installments:3,fulfillment:'shipping',recipientName:'Private Buyer',recipientPhone:'private-phone',address:'private-address'});
            planIds.push(result.installmentPlans[0].id);
            orderIds.push(result.id);
        }
        await pool.query("UPDATE installment_plans SET accepted_at='2026-01-01'");
        const overview=await service.overview(buyer,{limit:20});
        assert.equal(overview.wallet.outstanding,10500);assert.equal(overview.plans.items.length,20);
        assert.equal(overview.wallet.available,89500);
        assert(!JSON.stringify(overview).includes('private description'));
        assert(!JSON.stringify(overview).includes('private-address'));
        assert.equal(overview.plans.items[0].order.productSnapshot.title,'Product');
        const seen=new Set();let before;
        do{const page=await service.plansPage(buyer,{limit:20,before});page.items.forEach(p=>{assert.equal(p.installments.length,3);seen.add(p.id);});before=page.nextBefore;}while(before);
        assert.equal(seen.size,105);
        await assert.rejects(service.plansPage(other,{limit:20,before:planIds[0]}),{status:404});
        const sales=new Set();before=undefined;
        do{const page=await service.salesPage(seller,{limit:20,before});for(const row of page.items){sales.add(row.id);assert(!('recipientName'in row));assert(!('recipientPhone'in row));assert(!('deliveryAddress'in row));assert(!JSON.stringify(row).includes('private-'));}before=page.nextBefore;}while(before);
        assert.equal(sales.size,105);
        await assert.rejects(service.salesPage(other,{limit:20,before:orderIds[0]}),{status:404});
        const {MarketplaceService}=require('../../dist/marketplace/marketplace.service');
        const marketplace=new MarketplaceService(db);
        // Include tied and null confirmation times in both order pagination implementations.
        await pool.query("UPDATE orders SET confirmed_at='2026-01-01'");
        await pool.query("UPDATE orders SET confirmed_at=NULL WHERE id=$1",[orderIds[0]]);
        for (const read of [query=>service.salesPage(seller,query),query=>marketplace.ordersPage(buyer,query)]) {
            const ids=[];let before;
            do {const page=await read({limit:20,before});ids.push(...page.items.map(row=>row.id));before=page.nextBefore;} while(before);
            assert.equal(ids.length,105);assert.equal(new Set(ids).size,105);
            assert.equal(ids.at(-1),orderIds[0]);
        }
        await assert.rejects(marketplace.ordersPage(other,{limit:20,before:orderIds[0]}),{status:404});
        assert.deepEqual(await service.plansPage(other,{limit:20}),{items:[],nextBefore:null});
        const empty=await service.overview(other,{limit:20});assert.equal(empty.wallet.available,0);assert.equal(empty.plans.items.length,0);
        console.log('PASS: credit overview, 105 tied plans/sales paginated, cursor ownership, sales omit recipient PII; original purchase transactions still work');
    }finally{await db.$disconnect();}
}).catch(e=>{console.error(e);process.exitCode=1;});
