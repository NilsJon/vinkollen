import {matchProduct} from '../lib/match.mjs';
import {validatePage, fingerprint, publicJob} from './domain.mjs';
const latest = (db,id) => db.prepare('SELECT * FROM jobs WHERE store_id=? ORDER BY created_at DESC LIMIT 1').bind(id).first();
export {latest as latestJob};
export const readMeta = async (db,key) => {
  const row=await db.prepare('SELECT payload FROM meta WHERE key=?').bind(key).first();
  return row ? JSON.parse(row.payload) : null;
};
export async function beginJob(env,store) {
  const existing=await latest(env.DB,store.id);
  if (existing?.status==='running') return existing;
  if (!env.SYSTEMBOLAGET_API_KEY) throw Object.assign(new Error('Butikshämtningen är inte konfigurerad ännu.'),{status:503});
  const registry=await readMeta(env.DB,'registry');
  if (!registry) throw Object.assign(new Error('Betygsregistret behöver importeras först.'),{status:503});
  const now=Date.now(), day=new Date().toISOString().slice(0,10), id=crypto.randomUUID();
  const state={store,registry,phase:'catalog',loaded:0,total:null,nextPage:1,direction:'Ascending',firstFingerprint:null,failures:0};
  // Conditional INSERT and budget increment are one transaction. Other isolates
  // cannot create duplicate jobs or race past the daily upstream-fetch budget.
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO budget(day,count) VALUES(?,0)').bind(day),
    env.DB.prepare(`INSERT INTO jobs(id,store_id,status,state,created_at)
      SELECT ?,?,'running',?,? WHERE (SELECT count FROM budget WHERE day=?)<20
      AND NOT EXISTS(SELECT 1 FROM jobs WHERE store_id=? AND (status='running' OR created_at>?))`)
      .bind(id,store.id,JSON.stringify(state),now,day,store.id,now-3600000),
    env.DB.prepare('UPDATE budget SET count=count+1 WHERE day=? AND EXISTS(SELECT 1 FROM jobs WHERE id=?)').bind(day,id),
  ]);
  const job=await latest(env.DB,store.id);
  if(job?.id!==id && job?.status!=='running') throw Object.assign(new Error('Vänta en timme mellan butiksuppdateringar. Högst 20 nya hämtningar tillåts per dygn.'),{status:429});
  if(!job) throw Object.assign(new Error('Dagens hämtningsgräns är nådd. Försök igen i morgon.'),{status:429});
  return job;
}
async function upstream(env,state,fetchImpl) {
  const page=state.phase==='verify'?1:state.nextPage;
  const query=new URLSearchParams({page:String(page),size:'30',categoryLevel1:'Vin',storeId:state.store.id,isInStoreAssortmentSearch:'true',sortBy:'Name',sortDirection:state.phase==='verify'?'Ascending':state.direction});
  const response=await fetchImpl(`https://api-extern.systembolaget.se/sb-api-ecommerce/v2/productsearch/search?${query}`,{
    headers:{'Ocp-Apim-Subscription-Key':env.SYSTEMBOLAGET_API_KEY,Accept:'application/json'},signal:AbortSignal.timeout(20000)});
  if(!response.ok) throw new Error(`Systembolaget svarade med HTTP ${response.status}.`);
  const data=await response.json();
  const meta=validatePage(data,state.total);
  const size=Math.max(0,Math.min(30,meta.docCount-(page-1)*30));
  if(data.products.length!==size || (page<Math.max(1,meta.totalPages)&&meta.nextPage!==page+1)
    || data.products.some(p=>typeof p.productId!=='string'||typeof p.productNumber!=='string')) throw new Error('En produktsida är ofullständig.');
  return data;
}
export async function advanceJob(env,id,{fetchImpl=fetch}={}) {
  const token=crypto.randomUUID(),now=Date.now();
  const claim=await env.DB.prepare("UPDATE jobs SET token=?,lease_until=? WHERE id=? AND status='running' AND lease_until<? RETURNING *")
    .bind(token,now+120000,id,now).first();
  if(!claim) return;
  const state=JSON.parse(claim.state);
  try {
    const data=await upstream(env,state,fetchImpl);
    if(state.phase==='verify') {
      if(await fingerprint(data.products)!==state.firstFingerprint) throw new Error('Sortimentets första sida ändrades under hämtningen. Försök uppdatera igen.');
      const count=await env.DB.prepare('SELECT count(*) n FROM items WHERE job_id=?').bind(id).first();
      if(count.n!==state.total) throw new Error('Butikens hela sortiment kunde inte verifieras.');
      const at=new Date().toISOString();
      const currentRegistry=await readMeta(env.DB,'registry');
      const snapshot={store:state.store,fetchedAt:at,total:state.total,totalPages:state.totalPages,
        pagesLoaded:Array.from({length:state.totalPages},(_,i)=>i+1),storeComplete:true,ratingsComplete:true,failures:[],ratings:currentRegistry?.id===state.registry.id?currentRegistry:state.registry,matchedAt:at};
      state.phase='complete';state.loaded=state.total;
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO snapshots(store_id,job_id,payload) SELECT ?,?,json_set(?,'$.ratings',json(CASE WHEN json_extract((SELECT payload FROM meta WHERE key='registry'),'$.id')=? THEN (SELECT payload FROM meta WHERE key='registry') ELSE ? END)) WHERE EXISTS(SELECT 1 FROM jobs WHERE id=? AND token=?)
          ON CONFLICT(store_id) DO UPDATE SET job_id=excluded.job_id,payload=excluded.payload`).bind(state.store.id,id,JSON.stringify(snapshot),state.registry.id,JSON.stringify(state.registry),id,token),
        env.DB.prepare("UPDATE jobs SET status='complete',state=?,token=NULL,lease_until=0,error=NULL WHERE id=? AND token=?").bind(JSON.stringify(state),id,token),
      ]);
      return;
    }
    if(state.total===null) {state.total=data.metadata.docCount;state.totalPages=Math.max(1,data.metadata.totalPages);state.firstFingerprint=await fingerprint(data.products);}
    const pageRegistry=await readMeta(env.DB,'registry');
    if(pageRegistry?.id!==state.registry.id) throw new Error('Betygsregistrets generation ändrades under butikshämtningen.');
    const revision=pageRegistry.revision??null;
    const refs=[...new Set(data.products.flatMap(p=>[p.productNumberShort,p.productNumber]).filter(x=>/^\d+$/.test(x??'')))];
    const reviews=refs.length ? (await env.DB.prepare(`SELECT payload FROM reviews WHERE generation=? AND article IN (${refs.map(()=>'?').join(',')})`)
      .bind(state.registry.id,...refs).all()).results.map(r=>JSON.parse(r.payload)) : [];
    const statements=data.products.map(p=>env.DB.prepare(`INSERT OR IGNORE INTO items(job_id,product_id,payload)
      SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM jobs WHERE id=? AND token=?) AND json_extract((SELECT payload FROM meta WHERE key='registry'),'$.revision') IS ?`).bind(id,p.productId,JSON.stringify(matchProduct(p,reviews)),id,token,revision));
    // Persist each page before advancing. Replaying a page is harmless.
    if(statements.length) await env.DB.batch(statements);
    if(((await readMeta(env.DB,'registry'))?.revision??null)!==revision) {
      await env.DB.prepare('UPDATE jobs SET token=NULL,lease_until=0 WHERE id=? AND token=?').bind(id,token).run();
      return;
    }
    const count=await env.DB.prepare('SELECT count(*) n FROM items WHERE job_id=?').bind(id).first();
    state.loaded=count.n;state.nextPage++;state.failures=0;
    if(state.nextPage>state.totalPages || (state.direction==='Descending'&&state.loaded===state.total)) {
      if(state.loaded===state.total) state.phase='verify';
      else if(state.direction==='Ascending') {state.direction='Descending';state.nextPage=1;}
      else throw new Error('Alla unika produkter kunde inte hämtas. Det tidigare butiksunderlaget behålls.');
    }
    await env.DB.prepare('UPDATE jobs SET state=?,token=NULL,lease_until=0,error=NULL WHERE id=? AND token=?').bind(JSON.stringify(state),id,token).run();
  } catch(error) {
    state.failures=(state.failures??0)+1;
    const failed=state.failures>=3; if(failed) state.phase='error';
    await env.DB.prepare('UPDATE jobs SET state=?,status=?,error=?,token=NULL,lease_until=? WHERE id=? AND token=?')
      .bind(JSON.stringify(state),failed?'error':'running',error.message,failed?0:Date.now()+10000,id,token).run();
  }
}
export async function snapshot(env,id) {
  const row=await env.DB.prepare('SELECT * FROM snapshots WHERE store_id=?').bind(id).first();
  if(!row) return null;
  const rows=await env.DB.prepare('SELECT payload FROM items WHERE job_id=?').bind(row.job_id).all();
  const value=JSON.parse(row.payload);
  if(rows.results.length!==value.total) throw new Error('Det sparade butiksunderlaget är ofullständigt.');
  return {...value,wines:rows.results.map(r=>JSON.parse(r.payload)),canRefresh:Boolean(env.SYSTEMBOLAGET_API_KEY)};
}
