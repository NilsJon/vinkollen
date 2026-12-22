import {storeId,searchStores,publicJob,isD1QuotaError} from './domain.mjs';
import {readMeta,latestJob,beginJob,advanceJob,snapshot} from './jobs.mjs';
import {fetchReviewText} from '../lib/review-text.mjs';
import {placement} from './placement.mjs';
import {tickRatingSync,ratingSyncStatus} from './rating-sync.mjs';
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const redirectHosts=new Set(['www.druvkollen.se','vin.goodbearconsulting.se','www.vin.goodbearconsulting.se']);
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(redirectHosts.has(url.hostname)) {
      url.protocol='https:';
      url.hostname='druvkollen.se';
      url.port='';
      return Response.redirect(url,308);
    }
    if(!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if(request.method==='POST' && request.headers.get('Origin')!==url.origin) return json({error:'Otillåtet ursprung.'},403);
      if(url.pathname==='/api/stores'&&request.method==='GET') {
        const directory=await readMeta(env.DB,'directory');
        if(!directory) return json({error:'Butikslistan behöver importeras först.'},503);
        return json({...directory,stores:searchStores(directory.stores,(url.searchParams.get('q')??'').slice(0,100)),total:directory.stores.length});
      }
      const id=storeId(url.searchParams.get('storeId')??'0165');
      if(url.pathname==='/api/placement'&&request.method==='GET') {
        return json(await placement(env,id,url.searchParams.get('productId')??''));
      }
      if(url.pathname==='/api/review'&&request.method==='GET') {
        const productId=url.searchParams.get('productId')??'';
        if(!/^\d{1,32}$/.test(productId)) return json({error:'Ogiltig produkt.'},400);
        const row=await env.DB.prepare('SELECT items.payload FROM snapshots JOIN items ON items.job_id=snapshots.job_id WHERE snapshots.store_id=? AND items.product_id=?').bind(id,productId).first();
        const wine=row?JSON.parse(row.payload):null;
        if(!wine?.rating?.url) return json({error:'Ingen säker recension finns för vinet.'},404);
        const path=new URL(wine.rating.url).pathname;
        const cached=await env.DB.prepare('SELECT payload FROM review_text WHERE path=?').bind(path).first();
        if(cached) return json(JSON.parse(cached.payload));
        const registry=await env.DB.prepare('SELECT payload FROM snapshots WHERE store_id=?').bind(id).first();
        const generation=JSON.parse(registry.payload).ratings.id;
        const candidates=await env.DB.prepare('SELECT payload FROM reviews WHERE generation=? AND article IN (?,?)').bind(generation,wine.number,wine.shortNumber).all();
        const review=candidates.results.map(r=>JSON.parse(r.payload)).find(r=>r.wineBottleUrl===path);
        if(!review) return json({error:'Recensionens källreferens saknas.'},404);
        const budget=await env.DB.prepare(`INSERT INTO budget(day,count) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET count=count+1 WHERE count<200 RETURNING count`)
          .bind('reviews-'+new Date().toISOString().slice(0,10)).first();
        if(!budget) return json({error:'Dagens gräns för nya recensioner är nådd. Läs recensionen hos Vinlocus.'},429);
        const value=await fetchReviewText({path,query:review.wineBottleName});
        await env.DB.prepare('INSERT OR IGNORE INTO review_text(path,payload) VALUES(?,?)').bind(path,JSON.stringify(value)).run();
        return json(value);
      }
      if(url.pathname==='/api/wines'&&request.method==='GET') {
        const value=await snapshot(env,id);
        return value?json(value):json({error:'Butikens viner har inte hämtats ännu.'},404);
      }
      if(url.pathname==='/api/status'&&request.method==='GET') {
        const registry=await readMeta(env.DB,'registry');
        return json({registry,activeRegistry:registry,ratingsSync:await ratingSyncStatus(env.DB),refresh:publicJob(await latestJob(env.DB,id))});
      }
      if(url.pathname==='/api/load'&&request.method==='POST') {
        // Continuation requests can only advance an existing job; a delayed tab
        // must never start another refresh after the old one has completed.
        if(url.searchParams.get('advance')==='1') {
          let job=await latestJob(env.DB,id);
          if(!job) return json({error:'Ingen hämtning pågår.'},409);
          if(job.status==='running' && job.lease_until<=Date.now()) {
            await advanceJob(env,job.id);
            job=await latestJob(env.DB,id);
          }
          if(job.status==='complete') return json(await snapshot(env,id));
          if(job.status==='error') return json({error:job.error??'Butikshämtningen misslyckades.'},502);
          const refresh=publicJob(job);
          const remaining=Math.max(0,job.lease_until-Date.now());
          const retryAfterMs=job.token?Math.min(1000,remaining):remaining;
          return json({pending:true,store:refresh.store,refresh,retryAfterMs},202);
        }
        const directory=await readMeta(env.DB,'directory');
        const store=directory?.stores.find(s=>s.id===id);
        if(!store) return json({error:'Butiken finns inte i butikslistan.'},404);
        const job=await beginJob(env,store);
        return json({pending:true,store,refresh:publicJob(job)},202);
      }
      return json({error:'Sidan finns inte.'},404);
    } catch(error) {
      if(isD1QuotaError(error)) {
        const now=Date.now(),reset=new Date(now);reset.setUTCHours(24,0,0,0);
        return Response.json({error:'Dagens gratis databasgräns är nådd. Vinlistan blir tillgänglig igen efter kl. '+reset.toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'})+'.'},
          {status:503,headers:{'Cache-Control':'no-store','Retry-After':String(Math.ceil((reset-now)/1000)),'X-Content-Type-Options':'nosniff'}});
      }
      if(!error.status) console.error('API request failed',error.message);
      return json({error:error.status?error.message:'Ett serverfel inträffade. Försök igen om en stund.'},error.status??502);
    }
  },
  async scheduled(_event,env,ctx) {
    // The Monday trigger starts the weekly job. Minute ticks resume bounded
    // steps and catch up after missed schedules or the first deployment.
    if(await tickRatingSync(env)) return;
    // One bounded step also resumes jobs when their browser tab closes.
    const row=await env.DB.prepare("SELECT id FROM jobs WHERE status='running' AND lease_until<? ORDER BY created_at LIMIT 1").bind(Date.now()).first();
    if(row) ctx.waitUntil(advanceJob(env,row.id));
  }
};
