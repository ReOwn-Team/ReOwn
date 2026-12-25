"use strict";
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { performance } = require("node:perf_hooks");
const { withPostgres } = require("../helpers/disposable-postgres.cjs");
withPostgres(async ({ url }) => {
    process.env.DATABASE_URL=url;
    const { PrismaService } = require("../../dist/prisma/prisma.service");
    const db=new PrismaService();
    const blockers=new Pool({connectionString:url});
    const held=[];
    try {
        await db.$connect();
        const timeout=await db.$queryRaw`SHOW statement_timeout`;
        assert.equal(timeout[0].statement_timeout,'5s');
        let start=performance.now();
        await assert.rejects(db.$queryRaw`SELECT pg_sleep(10)`);
        assert(performance.now()-start<7000,'Database must cancel the query');
        assert(await db.$queryRaw`SELECT 1`);
        const blocker=await blockers.connect();held.push(blocker);
        await blocker.query('SELECT pg_advisory_lock(948732)');
        let allAcquired;
        const acquired=new Promise(resolve=>{allAcquired=resolve;});
        let count=0;
        const waits=Array.from({length:10},()=>db.$transaction(async tx=>{
            if(++count===10)allAcquired();
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(948732)`;
        },{timeout:10000,maxWait:5000}).catch(()=>{}));
        await acquired;
        start=performance.now();
        await assert.rejects(db.$queryRaw`SELECT 1`);
        assert(performance.now()-start<3500,'Pool checkout must be bounded');
        await blocker.query('SELECT pg_advisory_unlock(948732)');
        await Promise.all(waits);
        assert(await db.$queryRaw`SELECT 1`);
        console.log('PASS: production adapter statement cancellation, pool checkout deadline and recovery');
    }finally{for(const client of held)client.release();await blockers.end();await db.$disconnect();}
}).catch(error=>{console.error(error);process.exitCode=1;});
