"use strict";
// PostgreSQL Timestamp(0) and Prisma both interpret these fields as UTC.
process.env.TZ = "UTC";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { withPostgres } = require("../helpers/disposable-postgres.cjs");

withPostgres(async ({ pool, url }) => {
    const { PrismaClient } = require("../../dist/generated/prisma/client");
    const { PrismaPg } = require("@prisma/adapter-pg");
    const { UsersService } = require("../../dist/services/users.service");
    let queries = [];
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: "event", level: "query" }] });
    db.$on("query", event => queries.push(event.query));
    try {
        const id = randomUUID(), family = randomUUID();
        await pool.query("INSERT INTO users(id,display_name,email,phone,password_hash,phone_verified,email_verified,kyc_status,role,status) VALUES($1,'User',$2,$3,'secret-not-in-result',0,0,0,'user','active')",[id,`${id}@example.com`,id]);
        await pool.query("INSERT INTO sessions(id,family_id,user_id,refresh_token_hash,expires_at) VALUES($1,$1,$2,$3,clock_timestamp()+INTERVAL '1 hour')",[family,id,'a'.repeat(64)]);
        const users = new UsersService(db, {}, {}, {});
        queries=[];
        const profile=await users.findActiveProfile(id,family);
        assert.equal(queries.length,1);assert(!('passwordHash' in profile));assert(!('sessions' in profile));
        await assert.rejects(users.findActiveProfile(id,randomUUID()),{status:401});
        await pool.query("UPDATE sessions SET revoked_at=clock_timestamp() WHERE family_id=$1",[family]);
        await assert.rejects(users.findActiveProfile(id,family),{status:401});
        await pool.query("UPDATE sessions SET revoked_at=NULL,expires_at=clock_timestamp()-INTERVAL '1 second' WHERE family_id=$1",[family]);
        await assert.rejects(users.findActiveProfile(id,family),{status:401});
        await pool.query("UPDATE sessions SET expires_at=clock_timestamp()+INTERVAL '1 hour' WHERE family_id=$1",[family]);
        await pool.query("UPDATE users SET role='admin' WHERE id=$1",[id]);
        assert.equal((await users.findActiveProfile(id,family)).role,'admin');
        await pool.query("UPDATE users SET status='locked' WHERE id=$1",[id]);
        await assert.rejects(users.findActiveProfile(id,family),{status:401});
        await assert.rejects(users.findActiveProfile(id),{status:401});
        console.log('PASS: active profile/session = one SQL query; revoked/expired/wrong family/locked denied; role changes immediate');
    } finally {await db.$disconnect();}
}).catch(error=>{console.error(error);process.exitCode=1;});
