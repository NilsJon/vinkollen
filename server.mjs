import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ReviewStore } from './lib/review-store.mjs';
import { syncStore } from './lib/catalog.mjs';
import { getDirectory, resolveStore, searchStores, storeFiles, validateStoreId } from './lib/stores.mjs';
import { fetchReviewText } from './lib/review-text.mjs';
import { fetchPlacement, PLACEMENT_TTL } from './lib/placement.mjs';

const root = path.resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const snapshots = new Map();
let pending = null;
let pendingStore = null;
const refreshTimes = new Map();
const progress = new Map();
const reviewTexts = new Map();
const placements = new Map();
async function readSnapshot(id) {
  for (const file of [storeFiles(id).snapshotFile, ...(id === '0165' ? [new URL('./data/snapshot.json', import.meta.url)] : [])]) {
    try {
      const value = JSON.parse(await readFile(file));
      if (value.store?.id === id) { snapshots.set(id, value); break; }
    } catch { /* Try legacy snapshot or retain last good per-store snapshot. */ }
  }
  return snapshots.get(id);
}
const reviews = new ReviewStore(fileURLToPath(new URL('./data/vinlocus.sqlite', import.meta.url)));
const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/stores' && req.method === 'GET') {
      const directory = await getDirectory();
      return json(res, 200, { stores: searchStores(directory.stores, (url.searchParams.get('q') ?? '').slice(0, 100)),
        total: directory.stores.length, fetchedAt: directory.fetchedAt, stale: Boolean(directory.stale) });
    }
    const storeId = url.pathname.startsWith('/api/')
      ? validateStoreId(url.searchParams.get('storeId') ?? '0165') : '0165';
    if(url.pathname==='/api/placement' && req.method==='GET') {
      const productId=url.searchParams.get('productId')??'';
      if(!/^\d{1,32}$/.test(productId)) return json(res,400,{error:'Ogiltig produkt.'});
      const snapshot=await readSnapshot(storeId);
      if(!snapshot?.wines.some(w=>w.id===productId)) return json(res,404,{error:'Vinet finns inte i den valda butikens underlag.'});
      const key=`${storeId}:${productId}`;
      let value=placements.get(key);
      if(!value || Date.now()-Date.parse(value.fetchedAt)>=PLACEMENT_TTL) {
        value=await fetchPlacement({storeId,productId,key:process.env.SYSTEMBOLAGET_API_KEY});
        placements.set(key,value);
      }
      return json(res,200,value);
    }
    if(url.pathname==='/api/review' && req.method==='GET') {
      const productId=url.searchParams.get('productId')??'';
      if(!/^\d{1,32}$/.test(productId)) return json(res,400,{error:'Ogiltig produkt.'});
      const snapshot=await readSnapshot(storeId);
      const wine=snapshot?.wines.find(w=>w.id===productId);
      if(!wine?.rating?.url) return json(res,404,{error:'Ingen säker recension finns för vinet.'});
      const sourcePath=new URL(wine.rating.url).pathname;
      if(!reviewTexts.has(sourcePath)) {
        const review=reviews.findByArticles([wine.number,wine.shortNumber],{importId:snapshot.ratings.id}).find(r=>r.wineBottleUrl===sourcePath);
        if(!review) return json(res,404,{error:'Recensionens källreferens saknas.'});
        reviewTexts.set(sourcePath,await fetchReviewText({path:sourcePath,query:review.wineBottleName}));
      }
      return json(res,200,reviewTexts.get(sourcePath));
    }
    if (url.pathname === '/api/wines' && req.method === 'GET') {
      const snapshot = await readSnapshot(storeId);
      if (!snapshot) return json(res, 404, { error: 'Butikens viner har inte hämtats ännu.' });
      let storeInfo = snapshot.store;
      try { storeInfo = await resolveStore(storeId); } catch { /* Cached data still works offline. */ }
      return json(res, 200, { ...snapshot, store: storeInfo, canRefresh: Boolean(process.env.SYSTEMBOLAGET_API_KEY) });
    }
    if (url.pathname === '/api/status' && req.method === 'GET') {
      const active = reviews.latestComplete();
      return json(res, 200, { registry: reviews.summary(),
        activeRegistry: active ? reviews.summary(active.id) : null,
        refresh: { ...(progress.get(storeId) ?? { phase: 'idle' }), storeId, running: pendingStore === storeId } });
    }
    if (url.pathname === '/api/load' && req.method === 'POST') {
      // Same-origin requests only. This prototype listens on loopback.
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Otillåtet ursprung.' });
      if (pending) return json(res, 409, { error: 'En hämtning pågår redan.' });
      const page = Number(url.searchParams.get('page') ?? 1);
      if (page !== 1) return json(res, 400, { error: 'Butiken uppdateras som en helhet; separata produktsidor stöds inte längre.' });
      if (Date.now() - (refreshTimes.get(storeId) ?? 0) < 60000) return json(res, 429, { error: 'Vänta en minut mellan butiksuppdateringarna.' });
      if (!reviews.latestComplete()) return json(res, 409, { error: 'Betygsregistret är inte färdigimporterat ännu. Det tidigare urvalet behålls.' });
      if (!process.env.SYSTEMBOLAGET_API_KEY) return json(res, 503, { error: 'Lägg till SYSTEMBOLAGET_API_KEY i .env och starta om servern.' });
      const storeInfo = await resolveStore(storeId);
      if (pending) return json(res, 409, { error: 'En hämtning pågår redan.' });
      refreshTimes.set(storeId, Date.now());
      pendingStore = storeId;
      progress.set(storeId, { phase: 'catalog', loaded: 0 });
      pending = (async () => {
        const snapshot = await syncStore({ store: reviews, storeInfo, onProgress: value => { progress.set(storeId, value); } });
        snapshots.set(storeId, snapshot);
        progress.set(storeId, { phase: 'complete', loaded: snapshot.wines.length, total: snapshot.total });
      })();
      try { await pending; }
      catch (error) { progress.set(storeId, { phase: 'error', error: error.message }); throw error; }
      finally { pending = null; pendingStore = null; }
      return json(res, 200, { ...snapshots.get(storeId), canRefresh: Boolean(process.env.SYSTEMBOLAGET_API_KEY) });
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Sidan finns inte.' });
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Metoden stöds inte.' });
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const filename = path.resolve(root, '.' + pathname);
    if (!filename.startsWith(root + path.sep)) return json(res, 403, { error: 'Åtkomst nekad.' });
    const content = await readFile(filename);
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };
    res.writeHead(200, {
      'Content-Type': `${types[path.extname(filename)] ?? 'application/octet-stream'}; charset=utf-8`,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' https://product-cdn.systembolaget.se; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    json(res, error.status ?? (error.code === 'ENOENT' ? 404 : 502), { error: error.code === 'ENOENT' ? 'Sidan finns inte.' : error.message });
  }
});
server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => console.log(`Vinkollen: http://localhost:${server.address().port}`));
