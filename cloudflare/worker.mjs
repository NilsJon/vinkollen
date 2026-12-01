import {storeId,searchStores,publicJob} from './domain.mjs';
import {readMeta,latestJob,beginJob,advanceJob,snapshot} from './jobs.mjs';
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if(request.method==='POST' && request.headers.get('Origin')!==url.origin) return json({error:'Otillåtet ursprung.'},403);
      if(url.pathname==='/api/stores'&&request.method==='GET') {
        const directory=await readMeta(env.DB,'directory');
        if(!directory) return json({error:'Butikslistan behöver importeras först.'},503);
        return json({...directory,stores:searchStores(directory.stores,(url.searchParams.get('q')??'').slice(0,100)),total:directory.stores.length});
      }
      const id=storeId(url.searchParams.get('storeId')??'0165');
      if(url.pathname==='/api/wines'&&request.method==='GET') {
        const value=await snapshot(env,id);
        return value?json(value):json({error:'Butikens viner har inte hämtats ännu.'},404);
      }
      if(url.pathname==='/api/status'&&request.method==='GET') {
        const registry=await readMeta(env.DB,'registry');
        return json({registry,activeRegistry:registry,refresh:publicJob(await latestJob(env.DB,id))});
      }
      if(url.pathname==='/api/load'&&request.method==='POST') {
        const directory=await readMeta(env.DB,'directory');
        const store=directory?.stores.find(s=>s.id===id);
        if(!store) return json({error:'Butiken finns inte i butikslistan.'},404);
        const existing=await latestJob(env.DB,id);
        // Continuation requests can only advance an existing job; a delayed tab
        // must never start another refresh after the old one has completed.
        if(url.searchParams.get('advance')==='1') {
          if(existing?.status==='running') await advanceJob(env,existing.id);
          const job=await latestJob(env.DB,id);
          if(job?.status==='complete') return json(await snapshot(env,id));
          if(job?.status==='error') return json({error:job.error??'Butikshämtningen misslyckades.'},502);
          if(!job) return json({error:'Ingen hämtning pågår.'},409);
          return json({pending:true,store,refresh:publicJob(job)},202);
        }
        const job=await beginJob(env,store);
        return json({pending:true,store,refresh:publicJob(job)},202);
      }
      return json({error:'Sidan finns inte.'},404);
    } catch(error) {
      if(!error.status) console.error('API request failed',error.message);
      return json({error:error.status?error.message:'Ett serverfel inträffade. Försök igen om en stund.'},error.status??502);
    }
  },
  async scheduled(_event,env,ctx) {
    // One page per invocation also resumes jobs when their browser tab closes.
    const row=await env.DB.prepare("SELECT id FROM jobs WHERE status='running' AND lease_until<? ORDER BY created_at LIMIT 1").bind(Date.now()).first();
    if(row) ctx.waitUntil(advanceJob(env,row.id));
  }
};
