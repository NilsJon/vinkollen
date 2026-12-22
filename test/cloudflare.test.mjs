import {test} from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../test-support/d1.mjs';
import {beginJob,advanceJob,latestJob,snapshot} from '../cloudflare/jobs.mjs';
import worker from '../cloudflare/worker.mjs';
import {placement} from '../cloudflare/placement.mjs';
// Exercise actual SQL, transactions, indexes and matching offline.
const store={id:'0165',label:'Testbutik',city:'Stockholm'};
const product=i=>({productId:String(i),productNumber:String(i)+'01',productNumberShort:String(i),productNameBold:'Testvin',producerName:'Testproducent',volume:750,price:139,vintage:'2024'});
const page=(products,total)=>({metadata:{docCount:total,totalPages:Math.ceil(total/30),nextPage:products.length===30?2:-1},products});
async function setup(){const {db,sqlite}=database();for(const [key,data] of [['directory',{stores:[store]}],['registry',{id:1,status:'complete',savedReviews:1}]])await db.prepare('INSERT INTO meta VALUES(?,?)').bind(key,JSON.stringify(data)).run();return {DB:db,SYSTEMBOLAGET_API_KEY:'test',sqlite};}
test('the legacy and www hosts redirect permanently without reading assets or D1',async()=>{
 for(const host of ['vin.goodbearconsulting.se','www.vin.goodbearconsulting.se','www.druvkollen.se']) {
   const redirect=await worker.fetch(new Request(`http://${host}/api/status?storeId=0165`),{});
   assert.equal(redirect.status,308);
   assert.equal(redirect.headers.get('Location'),'https://druvkollen.se/api/status?storeId=0165');
 }
 const path=await worker.fetch(new Request('https://vin.goodbearconsulting.se//another.example/path'),{});
 assert.equal(path.headers.get('Location'),'https://druvkollen.se//another.example/path');
 const current=await worker.fetch(new Request('https://druvkollen.se/'),{ASSETS:{fetch:()=>new Response('Druvkollen')}});
 assert.equal(await current.text(),'Druvkollen');
});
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
test('a large store with overlapping pages completes in bounded parallel steps',async()=>{
 const env=await setup();try {
 const total=1240, totalPages=Math.ceil(total/30);
 const products=Array.from({length:total},(_,i)=>product(i+100));
 const ascending=[...products];
 ascending[30]=ascending[29];
 const descending=[...products].reverse();
 let active=0, peak=0, requests=0, steps=0;
 const fetchImpl=async url=>{
   requests++;
   peak=Math.max(peak,++active);
   await new Promise(resolve=>setImmediate(resolve));
   active--;
   const query=new URL(url).searchParams;
   const n=Number(query.get('page'));
   const source=query.get('sortDirection')==='Descending'?descending:ascending;
   return Response.json({metadata:{docCount:total,totalPages,nextPage:n+1},products:source.slice((n-1)*30,n*30)});
 };
 const job=await beginJob(env,store);
 while(steps<totalPages*2+1 && (await latestJob(env.DB,store.id)).status==='running') {
   await advanceJob(env,job.id,{fetchImpl});
   steps++;
 }
 assert.equal((await snapshot(env,store.id))?.wines.length,total);
 assert.ok(steps<=20,`browser round trips: ${steps}`);
 assert.ok(peak>=2 && peak<=5,`peak concurrent requests: ${peak}`);
 assert.ok(requests<=totalPages*2+1,`Systembolaget requests: ${requests}`);
 }finally{env.sqlite.close();}
});
test('a failed parallel step backs off and resumes from the saved checkpoint',async t=>{
 const env=await setup();try {
 const total=181, totalPages=Math.ceil(total/30);
 const products=Array.from({length:total},(_,i)=>product(i+100));
 let fail=true;
 const pages=[];
 t.mock.method(globalThis,'fetch',async url=>{
   const n=Number(new URL(url).searchParams.get('page'));
   pages.push(n);
   if(n===4 && fail) return new Response(null,{status:429});
   return Response.json({metadata:{docCount:total,totalPages,nextPage:n+1},products:products.slice((n-1)*30,n*30)});
 });
 const post=advance=>worker.fetch(new Request(`https://vin.example/api/load?storeId=0165${advance?'&advance=1':''}`,
   {method:'POST',headers:{Origin:'https://vin.example'}}),env);
 assert.equal((await post(false)).status,202);
 assert.equal((await (await post(true)).json()).refresh.loaded,30);
 const retry=await (await post(true)).json();
 assert.ok(retry.retryAfterMs>0);
 assert.equal(retry.refresh.loaded,30);
 assert.equal((await post(true)).status,202);
 assert.deepEqual(pages,[1,2,3,4,5,6]);
 assert.equal(await snapshot(env,store.id),null);
 fail=false;
 env.sqlite.exec('UPDATE jobs SET lease_until=0');
 assert.equal((await (await post(true)).json()).refresh.loaded,90);
 assert.equal((await (await post(true)).json()).refresh.loaded,150);
 assert.equal((await (await post(true)).json()).refresh.phase,'verify');
 const complete=await post(true);
 assert.equal(complete.status,200);
 assert.equal((await complete.json()).wines.length,total);
 assert.deepEqual(pages,[1,2,3,4,5,6,2,3,4,5,6,7,1]);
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

test('daily D1 quota exhaustion returns a clear retryable response without leaking database errors',async()=>{
 const env={DB:{prepare(){return{bind(){return this;},async first(){throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");}};}}};
 const result=await worker.fetch(new Request('https://vin.example/api/status'),env);
 assert.equal(result.status,503);assert.ok(Number(result.headers.get('Retry-After'))>0);
 assert.match((await result.json()).error,/databasgräns/);
});
