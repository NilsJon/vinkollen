import {compactReview} from '../lib/review-data.mjs';
import {articleReference, matchProduct} from '../lib/match.mjs';
import {readMeta} from './jobs.mjs';

const PAGE_SIZE = 25, MATCH_BATCH = 5, DAY = 86400000;
export function nextWeeklyRun(now) {
  const date = new Date(now);
  date.setUTCHours(3,0,0,0);
  date.setUTCDate(date.getUTCDate() + (8-date.getUTCDay())%7);
  if(date.getTime() <= now) date.setUTCDate(date.getUTCDate()+7);
  return date.getTime();
}
const stamp = date => {
  if(typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(date) || !Number.isFinite(Date.parse(date))) throw new Error('En Vinlocus-bedömning saknar giltigt publiceringsdatum.');
  return new Date(date).toISOString();
};
async function page(offset, fetchImpl) {
  const response = await fetchImpl('https://www.munskankarna.se/umbraco/surface/winesearch/listwinebottles/', {
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},
    body:new URLSearchParams({query:'',sortOrder:'WineBottleActivityPublished desc',pageIndex:String(offset),pageSize:String(PAGE_SIZE),isAdvancedSearch:'true',pointsMin:'0',priceMin:'0',isTypical:'false',canBeStored:'false'}),
    signal:AbortSignal.timeout(25000),
  });
  if(!response.ok) throw new Error(`Vinlocus svarade med HTTP ${response.status}.`);
  const value = await response.json();
  if(!Number.isInteger(value.total) || value.total<0 || !Array.isArray(value.result) || value.result.length!==Math.min(PAGE_SIZE,Math.max(0,value.total-offset))) throw new Error('Vinlocus returnerade en ofullständig sida.');
  const rows = value.result.map(raw => {
    if(typeof raw.wineBottleName!=='string' || !/^\/sv\/vinlocus\/[^?#]+$/.test(raw.wineBottleUrl??'')) throw new Error('Vinlocus returnerade en ogiltig källreferens.');
    const review=compactReview(raw);
    review.wineBottleActivityPublishDate=stamp(review.wineBottleActivityPublishDate);
    return review;
  });
  if(rows.some((r,i)=>i && rows[i-1].wineBottleActivityPublishDate<r.wineBottleActivityPublishDate)) throw new Error('Vinlocus svar är inte sorterat med senaste publicering först.');
  return {total:value.total,rows,head:JSON.stringify(rows.map(r=>[r.wineBottleUrl,r.wineBottleActivityPublishDate]))};
}
export function rematchWine(wine,reviews) {
  const product={productId:wine.id,productNumber:wine.number,productNumberShort:wine.shortNumber,
    productNameBold:wine.name,productNameThin:wine.subtitle,producerName:wine.producer,volume:wine.volume,vintage:wine.vintage};
  const result=matchProduct(product,reviews);
  return {...wine,rating:result.rating,conflicts:result.conflicts};
}
export async function ratingSyncStatus(db) {
  const row=await db.prepare('SELECT * FROM rating_sync WHERE id=1').first();
  if(!row) return null;
  const state=JSON.parse(row.state);
  return {running:row.status==='running',phase:state.phase??'idle',lastSuccess:row.last_success,
    nextRun:row.status==='idle'&&row.next_run?new Date(row.next_run).toISOString():null,
    retryAt:row.error&&row.next_run?new Date(row.next_run).toISOString():null,
    error:row.error,added:state.added??0,rematched:state.rematched??0};
}

// One bounded step per invocation. Both the schedule and manual maintenance use
// the same durable lease/checkpoint; no public endpoint can start this job.
export async function tickRatingSync(env,{now=Date.now(),fetchImpl=fetch}={}) {
  let row=await env.DB.prepare('SELECT * FROM rating_sync WHERE id=1').first();
  if(!row || row.next_run>now || row.lease_until>=now) return false;
  const registry=await readMeta(env.DB,'registry');
  if(!registry) return false;
  if(row.status!=='running') {
    // Initial catch-up starts seven days before the last complete import.
    const baseline=stamp(row.watermark??registry.updatedAt??registry.createdAt);
    const state={run:crypto.randomUUID(),generation:registry.id,phase:'fetch',offset:0,
      cutoff:new Date(Date.parse(baseline)-7*DAY).toISOString().slice(0,10),headDate:null,
      previousDate:null,total:null,head:null,restarts:0,failures:0,rematched:0,added:0};
    await env.DB.prepare("UPDATE rating_sync SET status='running',state=?,error=NULL WHERE id=1 AND status!='running' AND next_run<=?").bind(JSON.stringify(state),now).run();
  }
  const token=crypto.randomUUID();
  row=await env.DB.prepare("UPDATE rating_sync SET token=?,lease_until=? WHERE id=1 AND status='running' AND next_run<=? AND lease_until<? RETURNING *")
    .bind(token,now+120000,now,now).first();
  if(!row) return false;
  const state=JSON.parse(row.state);
  const guard="EXISTS(SELECT 1 FROM rating_sync WHERE id=1 AND token=?)";
  const checkpoint=()=>env.DB.prepare('UPDATE rating_sync SET state=?,token=NULL,lease_until=0,next_run=0,error=NULL WHERE id=1 AND token=?').bind(JSON.stringify({...state,failures:0}),token);
  try {
    if(registry.id!==state.generation) throw new Error('Betygsregistrets generation ändrades under veckohämtningen.');
    if(state.phase==='fetch' || state.phase==='verify') {
      if(state.offset>5000) throw new Error('Veckohämtningen nådde säkerhetsgränsen på 5 000 poster.');
      const value=await page(state.phase==='verify'?0:state.offset,fetchImpl);
      if(value.total===0 && registry.savedReviews>0) throw new Error('Vinlocus returnerade ett oväntat tomt register.');
      if(state.phase==='verify') {
        if(value.head!==state.head || value.total!==state.total) {
          if(++state.restarts>3) throw new Error('Vinlocus-listan ändrades upprepade gånger under hämtningen.');
          state.phase='fetch';state.offset=0;state.previousDate=null;state.headDate=null;state.head=null;state.total=null;
          await env.DB.batch([env.DB.prepare(`DELETE FROM rating_sync_pending WHERE run=? AND ${guard}`).bind(state.run,token),checkpoint()]);
          return true;
        }
        state.phase='publish';
        await checkpoint().run();return true;
      }
      if(state.total!==null && value.total!==state.total) {
        state.phase='verify';await checkpoint().run();return true;
      }
      if(state.previousDate && value.rows[0]?.wineBottleActivityPublishDate>state.previousDate) throw new Error('Datumordningen ändrades mellan Vinlocus-sidor.');
      if(state.offset===0) {state.head=value.head;state.total=value.total;state.headDate=value.rows[0]?.wineBottleActivityPublishDate??row.watermark;}
      const keep=value.rows.filter(r=>r.wineBottleActivityPublishDate.slice(0,10)>=state.cutoff);
      // The deployed registry indexes Systembolaget article references. Reviews
      // without one cannot be matched and are intentionally not imported here.
      const writes=keep.filter(r=>articleReference(r)!==null).map(r=>env.DB.prepare(`INSERT OR IGNORE INTO rating_sync_pending(run,path,article,payload) SELECT ?,?,?,? WHERE ${guard}`)
        .bind(state.run,r.wineBottleUrl,articleReference(r),JSON.stringify(r),token));
      state.offset+=value.rows.length;
      state.previousDate=value.rows.at(-1)?.wineBottleActivityPublishDate??null;
      if(keep.length!==value.rows.length || state.offset>=value.total) state.phase='verify';
      await env.DB.batch([...writes,checkpoint()]);return true;
    }
    if(state.phase==='publish') {
      state.phase='rematch';
      const updated={...registry,revision:state.run,syncing:true};
      await env.DB.batch([
        // Unary + removes TEXT affinity on the outer column so SQLite can use
        // both keys of the JSON expression index, rather than scan a generation
        // for every staged review. Values are still compared as strings.
        env.DB.prepare(`UPDATE rating_sync_pending SET is_new=1 WHERE run=? AND ${guard} AND NOT EXISTS(SELECT 1 FROM reviews WHERE generation=? AND json_extract(payload,'$.wineBottleUrl')=+rating_sync_pending.path)`).bind(state.run,token,state.generation),
        env.DB.prepare(`INSERT OR IGNORE INTO reviews(generation,id,article,payload) SELECT ?,'weekly:'||path,article,payload FROM rating_sync_pending WHERE run=? AND is_new=1 AND ${guard}`).bind(state.generation,state.run,token),
        // Bump the revision in the same transaction. Store pages use this as a
        // write guard so a concurrent page cannot publish pre-import matches.
        env.DB.prepare(`UPDATE meta SET payload=? WHERE key='registry' AND ${guard}`).bind(JSON.stringify(updated),token),
        env.DB.prepare(`INSERT OR IGNORE INTO rating_sync_items(run,job_id,product_id)
          SELECT ?,job_id,product_id FROM items WHERE ${guard}
          AND (job_id IN (SELECT job_id FROM snapshots WHERE json_extract(payload,'$.ratings.id')=?) OR job_id IN (SELECT id FROM jobs WHERE status='running' AND json_extract(state,'$.registry.id')=?))
          AND (json_extract(payload,'$.number') IN (SELECT article FROM rating_sync_pending WHERE run=? AND is_new=1 AND article!='')
            OR json_extract(payload,'$.shortNumber') IN (SELECT article FROM rating_sync_pending WHERE run=? AND is_new=1 AND article!=''))`).bind(state.run,token,state.generation,state.generation,state.run,state.run),
        checkpoint(),
      ]);return true;
    }
    if(state.phase==='rematch') {
      const tasks=(await env.DB.prepare('SELECT q.job_id,q.product_id,i.payload FROM rating_sync_items q LEFT JOIN items i ON i.job_id=q.job_id AND i.product_id=q.product_id WHERE q.run=? ORDER BY q.job_id,q.product_id LIMIT ?').bind(state.run,MATCH_BATCH).all()).results;
      const writes=[];
      for(const task of tasks) {
        if(task.payload) {
          const wine=JSON.parse(task.payload);
          const reviews=(await env.DB.prepare('SELECT payload FROM reviews WHERE generation=? AND article IN (?,?)').bind(state.generation,wine.number,wine.shortNumber??wine.number).all()).results.map(r=>JSON.parse(r.payload));
          const updated=rematchWine(wine,reviews);
          writes.push(env.DB.prepare(`UPDATE items SET payload=? WHERE job_id=? AND product_id=? AND ${guard}`).bind(JSON.stringify(updated),task.job_id,task.product_id,token));
          state.rematched++;
        }
        writes.push(env.DB.prepare(`DELETE FROM rating_sync_items WHERE run=? AND job_id=? AND product_id=? AND ${guard}`).bind(state.run,task.job_id,task.product_id,token));
      }
      if(!tasks.length) state.phase='finish';
      await env.DB.batch([...writes,checkpoint()]);return true;
    }
    if(state.phase==='finish') {
      const count=await env.DB.prepare('SELECT count(*) n FROM rating_sync_pending WHERE run=? AND is_new=1').bind(state.run).first();
      state.added=count.n;state.phase='idle';
      const completed=new Date(now).toISOString();
      const updated={...registry,savedReviews:registry.savedReviews+state.added,updatedAt:completed,revision:state.run,syncing:false,lastIncrementalSync:completed,lastAdded:state.added,sourceTotal:state.total};
      const watermark=[row.watermark,state.headDate].filter(Boolean).sort().at(-1)??completed;
      await env.DB.batch([
        env.DB.prepare(`UPDATE meta SET payload=? WHERE key='registry' AND ${guard}`).bind(JSON.stringify(updated),token),
        env.DB.prepare(`UPDATE snapshots SET payload=json_set(payload,'$.ratings',json(?),'$.matchedAt',?) WHERE json_extract(payload,'$.ratings.id')=? AND ${guard}`).bind(JSON.stringify(updated),completed,state.generation,token),
        env.DB.prepare(`DELETE FROM rating_sync_pending WHERE run=? AND ${guard}`).bind(state.run,token),
        env.DB.prepare("UPDATE rating_sync SET status='idle',state=?,watermark=?,last_success=?,next_run=?,token=NULL,lease_until=0,error=NULL WHERE id=1 AND token=?")
          .bind(JSON.stringify(state),watermark,completed,nextWeeklyRun(now),token),
      ]);return true;
    }
    throw new Error('Okänd fas i Vinlocus-uppdateringen.');
  } catch(error) {
    // Never persist an in-memory offset/phase that its transaction failed to
    // commit. Replaying the last durable step is safe; skipping it is not.
    const retryState=JSON.parse(row.state);
    retryState.failures=(retryState.failures??0)+1;
    if(state.restarts>3) retryState.restarts=0;
    await env.DB.prepare('UPDATE rating_sync SET state=?,error=?,token=NULL,lease_until=0,next_run=? WHERE id=1 AND token=?')
      .bind(JSON.stringify(retryState),error.message,now+Math.min(3600000,60000*2**Math.min(retryState.failures-1,6)),token).run();
    console.error('Vinlocus weekly sync:',error.message);
    return true;
  }
}
