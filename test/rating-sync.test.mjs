import {test} from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../test-support/d1.mjs';
import {tickRatingSync,nextWeeklyRun,ratingSyncStatus} from '../cloudflare/rating-sync.mjs';
import {readMeta,beginJob,advanceJob,snapshot} from '../cloudflare/jobs.mjs';
const NOW=Date.parse('2026-12-13T12:00:00Z');
const old={wineBottleName:'Testvin',wineBottleProducerName:'Producent',wineBottleVolume:'75',wineBottleYearName:'2024',wineBottleRatePoints:14,wineBottleRateCategorySymbol:1,wineBottlePrice:'100',wineBottleActivityPublishDate:'2026-11-20T00:00:00Z',wineBottleUrl:'/sv/vinlocus/old/testvin',wineBottleExternalLink:{text:'100'}};
const fresh={...old,wineBottleRatePoints:17,wineBottleActivityPublishDate:'2026-12-09T00:00:00Z',wineBottleUrl:'/sv/vinlocus/new/testvin'};
const wine={id:'100',number:'10001',shortNumber:'100',name:'Testvin',subtitle:'',producer:'Producent',volume:750,vintage:'2024',price:169,image:'https://product-cdn.systembolaget.se/test',country:'Frankrike',rating:{points:14}};
async function setup(){const {db,sqlite}=database();
 const registry={id:1,status:'complete',savedReviews:1,updatedAt:'2026-11-29T00:00:00Z'};
 await db.prepare('INSERT INTO meta VALUES(?,?)').bind('registry',JSON.stringify(registry)).run();
 await db.prepare('INSERT INTO reviews VALUES(?,?,?,?)').bind(1,'old','100',JSON.stringify(old)).run();
 for(const id of ['0165','0102']) {
 await db.prepare('INSERT INTO items VALUES(?,?,?)').bind(id,'100',JSON.stringify(wine)).run();
 await db.prepare('INSERT INTO snapshots VALUES(?,?,?)').bind(id,id,JSON.stringify({store:{id},total:1,ratings:registry,fetchedAt:'2026-11-10T00:00:00Z'})).run();
 }
 return {DB:db,sqlite,SYSTEMBOLAGET_API_KEY:'test'};
}
const upstream=(rows,calls=[])=>async(url,options)=>{
 assert.match(url,/munskankarna/);const p=options.body;
 assert.equal(p.get('sortOrder'),'WineBottleActivityPublished desc');
 const offset=Number(p.get('pageIndex')),size=Number(p.get('pageSize'));calls.push(offset);
 return Response.json({total:rows.length,result:rows.slice(offset,offset+size)});
};
async function complete(env,fetchImpl,start=NOW){
 for(let i=0;i<100;i++) {
  await tickRatingSync(env,{now:start+i*1000,fetchImpl});
  const row=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();
  assert.equal(row.error,null,row.error);
  if(row.last_success && row.status==='idle')return row;
 }
 throw new Error('Did not finish');
}
test('incremental sync adds only unseen source paths and rematches saved stores without catalog calls',async()=>{
 const env=await setup();try {
 const calls=[];const changedOld={...old,wineBottleActivityPublishDate:'2026-12-08T00:00:00Z',wineBottleRatePoints:20};
 const row=await complete(env,upstream([fresh,changedOld],calls));
 assert.deepEqual(calls,[0,0]);assert.equal(JSON.parse(row.state).added,1);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,2);
 assert.equal((await env.DB.prepare("SELECT payload FROM reviews WHERE id='old'").first()).payload,JSON.stringify(old));
 for(const id of ['0165','0102']) {
 const result=await snapshot(env,id);assert.equal(result.wines[0].rating.points,17);assert.equal(result.wines[0].rating.sameVintage,true);
 assert.equal(result.wines[0].price,169);assert.equal(result.wines[0].image,wine.image);
 assert.equal(result.fetchedAt,'2026-11-10T00:00:00Z');assert.equal(result.ratings.savedReviews,2);
 }
 await tickRatingSync(env,{now:NOW+100000,fetchImpl:()=>{throw new Error('Not due');}});
 assert.equal((await ratingSyncStatus(env.DB)).running,false);
 }finally{env.sqlite.close();}
});
test('pagination includes a complete cutoff date, resumes from saved offset and stops at older dates',async()=>{
 const env=await setup();try {
 await env.DB.prepare('UPDATE rating_sync SET watermark=? WHERE id=1').bind('2026-12-09T00:00:00Z').run();
 const rows=Array.from({length:52},(_,i)=>({...fresh,wineBottleUrl:'/sv/vinlocus/new/wine-'+i,wineBottleActivityPublishDate:i<28?'2026-12-02T00:00:00Z':'2026-12-01T00:00:00Z'}));
 const calls=[];const fetchImpl=upstream(rows,calls);
 await tickRatingSync(env,{now:NOW,fetchImpl});
 const partial=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();
 assert.equal(JSON.parse(partial.state).offset,25);assert.equal(partial.last_success,null);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,1);
 await complete(env,fetchImpl,NOW+1000);
 assert.deepEqual(calls,[0,25,0]);assert.equal((await readMeta(env.DB,'registry')).savedReviews,29);
 assert.equal((await env.DB.prepare('SELECT watermark FROM rating_sync WHERE id=1').first()).watermark,'2026-12-09T00:00:00Z');
 }finally{env.sqlite.close();}
});
test('lease excludes another invocation and a failure never advances the successful watermark',async()=>{
 const env=await setup();try {
 let unblock,started;const ready=new Promise(r=>started=r);const wait=new Promise(r=>unblock=r);let calls=0;
 const fetchImpl=async()=>{calls++;started();await wait;throw new Error('Network failed');};
 const first=tickRatingSync(env,{now:NOW,fetchImpl});await ready;
 assert.equal(await tickRatingSync(env,{now:NOW+1000,fetchImpl}),false);unblock();await first;
 assert.equal(calls,1);const row=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();
 assert.equal(row.watermark,null);assert.equal(row.last_success,null);assert.match(row.error,/Network failed/);
 assert.equal(JSON.parse(row.state).offset,0);
 await complete(env,upstream([fresh]),NOW+120000);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,2);
 }finally{env.sqlite.close();}
});
test('first-page verification restarts a changing feed before publishing anything',async()=>{
 const env=await setup();try {
 await tickRatingSync(env,{now:NOW,fetchImpl:upstream([fresh])});
 const newer={...fresh,wineBottleUrl:'/sv/vinlocus/new/newer',wineBottleActivityPublishDate:'2026-12-10T00:00:00Z'};
 await tickRatingSync(env,{now:NOW+1000,fetchImpl:upstream([newer,fresh])});
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,1);
 assert.equal((await env.DB.prepare('SELECT count(*) n FROM rating_sync_pending').first()).n,0);
 await complete(env,upstream([newer,fresh]),NOW+2000);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,3);
 }finally{env.sqlite.close();}
});
test('bad dates/order and incomplete pages preserve the published registry',async()=>{
 for(const rows of [[{...fresh,wineBottleActivityPublishDate:null}],[old,fresh]]) {
 const env=await setup();try {
 await tickRatingSync(env,{now:NOW,fetchImpl:upstream(rows)});
 const row=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();assert.ok(row.error);assert.equal(row.last_success,null);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,1);
 }finally{env.sqlite.close();}
 }
});
test('a replayed rematch is idempotent and a later weekly run does not re-add existing paths',async()=>{
 const env=await setup();try {
 await complete(env,upstream([fresh]));
 await complete(env,upstream([fresh]),nextWeeklyRun(NOW)+1000);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,2);
 assert.equal((await ratingSyncStatus(env.DB)).added,0);
 }finally{env.sqlite.close();}
});
test('weekly schedule uses Monday 03:00 UTC and is strictly in the future',()=>{
 assert.equal(new Date(nextWeeklyRun(NOW)).toISOString(),'2026-12-14T03:00:00.000Z');
 assert.equal(new Date(nextWeeklyRun(Date.parse('2026-12-14T03:00:00Z'))).toISOString(),'2026-12-21T03:00:00.000Z');
});

test('a store page retries if the rating revision changes between lookup and persistence',async()=>{
 const env=await setup();try {
 const job=await beginJob(env,{id:'0163',label:'Test'});
 const original=env.DB.prepare.bind(env.DB);let changed=false;
 env.DB.prepare=sql=>{
  const statement=original(sql);
  if(sql.startsWith('SELECT payload FROM reviews WHERE generation=')) {
   const all=statement.all.bind(statement);statement.all=async()=>{const result=await all();if(!changed){changed=true;const registry=await readMeta(env.DB,'registry');await original("UPDATE meta SET payload=? WHERE key='registry'").bind(JSON.stringify({...registry,revision:'new'})).run();}return result;};
  }
  return statement;
 };
 const product={productId:'100',productNumber:'10001',productNumberShort:'100',productNameBold:'Testvin',producerName:'Producent',volume:750,vintage:'2024'};
 const fetchImpl=async()=>Response.json({metadata:{docCount:1,totalPages:1},products:[product]});
 await advanceJob(env,job.id,{fetchImpl});
 assert.equal(JSON.parse((await env.DB.prepare('SELECT state FROM jobs WHERE id=?').bind(job.id).first()).state).nextPage,1);
 assert.equal((await env.DB.prepare('SELECT count(*) n FROM items WHERE job_id=?').bind(job.id).first()).n,0);
 await advanceJob(env,job.id,{fetchImpl});await advanceJob(env,job.id,{fetchImpl});
 assert.equal((await snapshot(env,'0163')).ratings.revision,'new');
 }finally{env.sqlite.close();}
});

test('failed staging/publishing transactions retain the last durable phase and can be replayed',async()=>{
 for(const failPhase of ['fetch','publish']) {
 const env=await setup();try {
 const fetchImpl=upstream([fresh]);
 if(failPhase==='publish') {await tickRatingSync(env,{now:NOW,fetchImpl});await tickRatingSync(env,{now:NOW+1000,fetchImpl});}
 const batch=env.DB.batch.bind(env.DB);let fail=true;
 env.DB.batch=async statements=>{if(fail){fail=false;throw new Error('D1 unavailable');}return batch(statements);};
 await tickRatingSync(env,{now:NOW+2000,fetchImpl});
 const row=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();
 assert.equal(JSON.parse(row.state).phase,failPhase);assert.equal(row.last_success,null);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,1);
 await complete(env,fetchImpl,NOW+120000);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,2);
 assert.equal((await snapshot(env,'0165')).wines[0].rating.points,17);
 }finally{env.sqlite.close();}
 }
});

test('reviews without numeric article references do not inflate the indexed register',async()=>{
 const env=await setup();try {
 await complete(env,upstream([{...fresh,wineBottleExternalLink:null}, {...fresh,wineBottleUrl:'/sv/vinlocus/new/with-reference'}]));
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,2);
 assert.equal((await ratingSyncStatus(env.DB)).added,1);
 }finally{env.sqlite.close();}
});

test('empty and truncated upstream responses cannot mark a populated registry as updated',async()=>{
 for(const body of [{total:0,result:[]},{total:100,result:[fresh]}]) {
 const env=await setup();try {
 await tickRatingSync(env,{now:NOW,fetchImpl:async()=>Response.json(body)});
 const status=await ratingSyncStatus(env.DB);assert.ok(status.error);assert.equal(status.lastSuccess,null);assert.equal(status.nextRun,null);assert.ok(status.retryAt);
 assert.equal((await readMeta(env.DB,'registry')).savedReviews,1);
 }finally{env.sqlite.close();}
 }
});

test('new-source lookup uses both index keys instead of scanning the generation per review',()=>{
 const {sqlite}=database();try {
 const query="EXPLAIN QUERY PLAN UPDATE rating_sync_pending SET is_new=1 WHERE run=? AND NOT EXISTS(SELECT 1 FROM reviews WHERE generation=? AND json_extract(payload,'$.wineBottleUrl')=+rating_sync_pending.path)";
 const plan=sqlite.prepare(query).all('run',1).map(row=>row.detail).join('\n');
 assert.match(plan,/reviews_source \(generation=\? AND <expr>=\?\)/);
 }finally{sqlite.close();}
});
