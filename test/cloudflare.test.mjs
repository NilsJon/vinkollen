import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {beginJob,advanceJob,latestJob,snapshot} from '../cloudflare/jobs.mjs';
import worker from '../cloudflare/worker.mjs';
import {placement} from '../cloudflare/placement.mjs';
// Exercise actual SQL, transactions, indexes and matching offline.
function database() {
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../migrations/0001_cloud.sql',import.meta.url),'utf8'));sqlite.exec(readFileSync(new URL('../migrations/0002_review_text.sql',import.meta.url),'utf8'));sqlite.exec(readFileSync(new URL('../migrations/0003_placements.sql',import.meta.url),'utf8'));
 const db={prepare(sql) {let args=[];const st=sqlite.prepare(sql);return {bind(...values){args=values;return this;},async first(){return st.get(...args)??null;},async all(){return {results:st.all(...args)};},async run(){return {meta:st.run(...args)};}};},async batch(statements){sqlite.exec('BEGIN');try {const results=[];for(const s of statements)results.push(await s.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const store={id:'0165',label:'Testbutik',city:'Stockholm'};
const product=i=>({productId:String(i),productNumber:String(i)+'01',productNumberShort:String(i),productNameBold:'Testvin',producerName:'Testproducent',volume:750,price:139,vintage:'2024'});
const page=(products,total)=>({metadata:{docCount:total,totalPages:Math.ceil(total/30),nextPage:products.length===30?2:-1},products});
async function setup(){const {db,sqlite}=database();for(const [key,data] of [['directory',{stores:[store]}],['registry',{id:1,status:'complete',savedReviews:1}]])await db.prepare('INSERT INTO meta VALUES(?,?)').bind(key,JSON.stringify(data)).run();return {DB:db,SYSTEMBOLAGET_API_KEY:'test',sqlite};}
test('cloud job checkpoints pages, reuses active job and only publishes after verification',async()=>{
 const env=await setup();try {
 const review={wineBottleName:'Testvin',wineBottleVolume:'75',wineBottleYearName:'2024',wineBottleRatePoints:15,wineBottleRateCategorySymbol:3,wineBottlePrice:'139',wineBottleExternalLink:{text:'100'}};
 await env.DB.prepare('INSERT INTO reviews VALUES(1,?,?,?)').bind('review','100',JSON.stringify(review)).run();
 const job=await beginJob(env,store);assert.equal((await beginJob(env,store)).id,job.id);
 const fetchImpl=async()=>Response.json(page([product(100)],1));
 await advanceJob(env,job.id,{fetchImpl});assert.equal(await snapshot(env,store.id),null);
 assert.equal(JSON.parse((await latestJob(env.DB,store.id)).state).phase,'verify');
 await advanceJob(env,job.id,{fetchImpl});const result=await snapshot(env,store.id);
 assert.equal(result.total,1);assert.equal(result.wines[0].rating.value.label,'Fynd');
 assert.equal((await latestJob(env.DB,store.id)).status,'complete');
 await assert.rejects(beginJob(env,store),e=>e.status===429);
 }finally{env.sqlite.close();}
});
test('lease prevents duplicate concurrent page requests',async()=>{
 const env=await setup();try {const job=await beginJob(env,store);let unblock;let started;const ready=new Promise(r=>started=r);const wait=new Promise(r=>unblock=r);let calls=0;
 const fetchImpl=async()=>{calls++;started();await wait;return Response.json(page([product(100)],1));};
 const first=advanceJob(env,job.id,{fetchImpl});await ready;await advanceJob(env,job.id,{fetchImpl});assert.equal(calls,1);unblock();await first;
 }finally{env.sqlite.close();}
});
test('changed verification page cannot replace the last published store',async()=>{
 const env=await setup();try {await env.DB.prepare('INSERT INTO items VALUES(?,?,?)').bind('old','9',JSON.stringify({id:'9'})).run();await env.DB.prepare('INSERT INTO snapshots VALUES(?,?,?)').bind(store.id,'old',JSON.stringify({total:1,store})).run();
 const job=await beginJob(env,store);await advanceJob(env,job.id,{fetchImpl:async()=>Response.json(page([product(100)],1))});
 for(let i=0;i<3;i++){await env.DB.prepare('UPDATE jobs SET lease_until=0 WHERE id=?').bind(job.id).run();await advanceJob(env,job.id,{fetchImpl:async()=>Response.json(page([product(101)],1))});}
 assert.equal((await latestJob(env.DB,store.id)).status,'error');assert.equal((await snapshot(env,store.id)).wines[0].id,'9');
 }finally{env.sqlite.close();}
});
test('daily fetch budget is persistent and cannot be exceeded',async()=>{
 const env=await setup();try {await env.DB.prepare('INSERT INTO budget VALUES(?,20)').bind(new Date().toISOString().slice(0,10)).run();await assert.rejects(beginJob(env,store),e=>e.status===429);assert.equal(await latestJob(env.DB,store.id),null);
 }finally{env.sqlite.close();}
});
test('cloud API enforces same origin, validates IDs and never starts work on GET',async()=>{
 const env=await setup();try {
 assert.equal((await worker.fetch(new Request('https://vin.example/api/load?storeId=0165',{method:'POST',headers:{Origin:'https://other.example'}}),env)).status,403);
 assert.equal((await worker.fetch(new Request('https://vin.example/api/status?storeId=../../etc'),env)).status,400);
 assert.equal((await worker.fetch(new Request('https://vin.example/api/load?storeId=0165'),env)).status,404);
 assert.equal(await latestJob(env.DB,store.id),null);
 assert.equal((await worker.fetch(new Request('https://vin.example/api/load?storeId=0165&advance=1',{method:'POST',headers:{Origin:'https://vin.example'}}),env)).status,409);
 }finally{env.sqlite.close();}
});

test('review endpoint uses the selected store snapshot and persistent source cache',async()=>{
 const env=await setup();try {
 const path='/sv/vinlocus/provning/testvin-2024';
 await env.DB.prepare('INSERT INTO items VALUES(?,?,?)').bind('seed','100',JSON.stringify({id:'100',rating:{url:'https://www.munskankarna.se'+path}})).run();
 await env.DB.prepare('INSERT INTO snapshots VALUES(?,?,?)').bind(store.id,'seed',JSON.stringify({store,total:1})).run();
 await env.DB.prepare('INSERT INTO review_text VALUES(?,?)').bind(path,JSON.stringify({text:'Cachad recension',url:'https://www.munskankarna.se'+path})).run();
 const result=await worker.fetch(new Request('https://vin.example/api/review?storeId=0165&productId=100'),env);
 assert.equal(result.status,200);assert.equal((await result.json()).text,'Cachad recension');
 assert.equal((await worker.fetch(new Request('https://vin.example/api/review?storeId=0166&productId=100'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://vin.example/api/review?storeId=0165&productId=bad'),env)).status,400);
 }finally{env.sqlite.close();}
});

test('placement cache is store-specific, expires after six hours and requires store membership',async()=>{
 const env=await setup();try {
 for(const id of ['0165','0166']) {
   await env.DB.prepare('INSERT INTO items VALUES(?,?,?)').bind(id,'100',JSON.stringify({id:'100'})).run();
   await env.DB.prepare('INSERT INTO snapshots VALUES(?,?,?)').bind(id,id,JSON.stringify({total:1})).run();
 }
 let calls=0;const now=Date.now();
 const fetchImpl=async url=>{calls++;const id=url.includes('/0165/')?'0165':'0166';return Response.json({storeId:id,productId:'100',shelf:id==='0165'?'09-11-02':'04-03'});};
 assert.equal((await placement(env,'0165','100',{fetchImpl,now})).section,'09');
 assert.equal((await placement(env,'0165','100',{fetchImpl,now:now+1000})).shelf,'11');
 assert.equal(calls,1);
 assert.equal((await placement(env,'0166','100',{fetchImpl,now})).section,'04');
 assert.equal(calls,2);
 await placement(env,'0165','100',{fetchImpl,now:now+6*60*60*1000});assert.equal(calls,3);
 await assert.rejects(placement(env,'0167','100',{fetchImpl}),e=>e.status===404);
 await assert.rejects(placement(env,'0165','bad',{fetchImpl}),e=>e.status===400);
 assert.equal(calls,3);
 const response=await worker.fetch(new Request('https://vin.example/api/placement?storeId=0166&productId=100'),env);
 assert.equal(response.status,200);assert.equal((await response.json()).section,'04');
 }finally{env.sqlite.close();}
});

test('placement budget caps new upstream lookups while cached placements remain available',async()=>{
 const env=await setup();try {
 await env.DB.prepare('INSERT INTO items VALUES(?,?,?)').bind('seed','100','{}').run();
 await env.DB.prepare('INSERT INTO snapshots VALUES(?,?,?)').bind('0165','seed','{}').run();
 await env.DB.prepare('INSERT INTO budget VALUES(?,2000)').bind('placements-'+new Date().toISOString().slice(0,10)).run();
 await assert.rejects(placement(env,'0165','100',{fetchImpl:()=>{throw new Error('Must not fetch');}}),e=>e.status===429);
 await env.DB.prepare('INSERT INTO placements VALUES(?,?,?,?)').bind('0165','100',JSON.stringify({section:'09',shelf:'11'}),Date.now()).run();
 assert.equal((await placement(env,'0165','100')).section,'09');
 }finally{env.sqlite.close();}
});
