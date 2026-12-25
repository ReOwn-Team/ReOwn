"use strict";
// Uses an already-installed Redis Docker image; owns only its uniquely named container.
require("reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const net = require("node:net");
const { setTimeout: sleep } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const { ProductInspectionWorker } = require("../../dist/inspection/product-inspection.worker");
const { createRedisConnection, RedisService } = require("../../dist/redis/redis.service");
const container=`reown-redis-lifecycle-${randomUUID()}`;
const docker=(...args)=>{
    const result=spawnSync("docker",args,{encoding:"utf8",timeout:20000});
    if(result.status!==0)throw new Error(`Docker ${args[0]} failed: ${result.stderr||result.error}`);
    return result.stdout.trim();
};
async function until(test,label){
    const end=Date.now()+10000;
    while(Date.now()<end){if(await test())return;await sleep(50);}
    throw new Error(`Timed out: ${label}`);
}
async function bounded(action,label){
    let timer;
    try {return await Promise.race([action(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`Unbounded ${label}`)),4000);})]);}
    finally {clearTimeout(timer);}
}
(async()=>{
    let owned=false,paused=false,worker,redis;
    try {
        const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
        docker('run','--detach','--pull','never','--name',container,'-p',`127.0.0.1:${port}:6379`,'redis:8-alpine','redis-server','--save','','--appendonly','no');owned=true;
        Object.assign(process.env,{NODE_ENV:'test',INSPECTION_WORKER_ENABLED:'true',REDIS_URL:`redis://127.0.0.1:${port}`,REDIS_KEY_PREFIX:`lifecycle:${randomUUID()}`});
        await until(()=>{try{return docker('exec',container,'redis-cli','ping')==='PONG';}catch{return false;}},'container ready');
        redis=new RedisService(await createRedisConnection());
        assert.equal(await redis.ping(),true);
        const { OtpStore } = require('../../dist/otp/otp.store');
        const { PasswordResetStore } = require('../../dist/otp/password-reset.store');
        for (const [store, key, makeRecord] of [
            [new OtpStore(redis), `${redis.prefix}otp:challenge:cas-test`, version => ({ version, ready:false, attempts:0, digest:'digest', sealed:'sealed', recipientKey:'recipient', purpose:'login', emailHint:'x', expiresAt:Date.now()+60000 })],
            [new PasswordResetStore(redis), `${redis.prefix}otp:password-reset:cas-test:challenge`, version => ({ version, ready:false, digest:'digest', userId:randomUUID(), fingerprint:'fingerprint' })],
        ]) {
            await redis.atomic("redis.call('SET',KEYS[1],ARGV[1],'PX',60000);return 1",[key],[JSON.stringify(makeRecord('new'))]);
            await store.activate('cas-test','stale').catch(()=>{});
            await store.discard('cas-test','stale');
            let raw=JSON.parse(await redis.atomic("return redis.call('GET',KEYS[1])",[key],[]));
            assert.equal(raw.ready,false);
            await store.activate('cas-test','new');
            raw=JSON.parse(await redis.atomic("return redis.call('GET',KEYS[1])",[key],[]));
            assert.equal(raw.ready,true);
            const ttl=await redis.atomic("return redis.call('PTTL',KEYS[1])",[key],[]);assert(ttl>0&&ttl<=60000);
            await store.discard('cas-test','new');
            assert.equal(await redis.atomic("return redis.call('GET',KEYS[1])",[key],[]),null);
        }
        console.log('PASS: shared OTP activation/discard preserve TTL and ignore stale versions for both stores');
        const jobs=new Map();const executions=new Map();
        worker=new ProductInspectionWorker({productInspection:{updateMany:async()=>({count:0}),findMany:async()=>[...jobs].map(([id,attempts])=>({id,attempts}))}},{},{});
        worker.purge=async()=>{};
        worker.run=async id=>{if(jobs.delete(id))executions.set(id,(executions.get(id)||0)+1);};
        worker.onModuleInit();
        await until(()=>worker.producer.status==='ready','producer connected');
        const first=randomUUID();jobs.set(first,0);await worker.reconcile();await until(()=>executions.has(first),'first job consumed');
        const second=randomUUID();jobs.set(second,0);
        docker('pause',container);paused=true;
        const start=performance.now();
        await bounded(()=>worker.reconcile(),'paused Redis enqueue');
        assert(performance.now()-start<3500);assert.equal(worker.scanning,false);assert(jobs.has(second));
        docker('unpause',container);paused=false;
        await until(async()=>{await worker.reconcile();return executions.has(second);},'reconciliation recovery');
        assert.equal(executions.get(second),1);
        docker('stop','--time','1',container);
        await until(()=>worker.producer.status!=='ready','producer detects outage');
        const third=randomUUID();jobs.set(third,0);
        await bounded(()=>worker.reconcile(),'disconnected reconcile');assert(jobs.has(third));
        docker('start',container);
        await until(async()=>{if(worker.producer.status==='ready')await worker.reconcile();return executions.has(third);},'restart recovery');
        await until(()=>redis.ready,'API Redis reconnect');assert.equal(await redis.ping(),true);
        docker('pause',container);paused=true;
        await bounded(()=>worker.onModuleDestroy(),'worker shutdown during outage');worker=null;
        await bounded(()=>redis.onModuleDestroy(),'API Redis shutdown');redis=null;
        console.log('PASS: enqueue deadline, pending work preserved, reconnect/reconcile recovery, one execution per test claim, bounded shutdown');
    } finally {
        if(owned&&paused){try{docker('unpause',container);}catch{}}
        await worker?.onModuleDestroy();await redis?.onModuleDestroy();
        if(owned)docker('rm','-f',container);
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
