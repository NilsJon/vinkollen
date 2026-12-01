import {fetchPlacement, PLACEMENT_TTL} from '../lib/placement.mjs';

export async function placement(env, storeId, productId, {fetchImpl = fetch, now = Date.now()} = {}) {
  if (!/^\d{1,32}$/.test(productId)) throw Object.assign(new Error('Ogiltig produkt.'), {status:400});
  const wine = await env.DB.prepare('SELECT items.product_id FROM snapshots JOIN items ON items.job_id=snapshots.job_id WHERE snapshots.store_id=? AND items.product_id=?').bind(storeId, productId).first();
  if (!wine) throw Object.assign(new Error('Vinet finns inte i den valda butikens underlag.'), {status:404});
  const cached = await env.DB.prepare('SELECT payload, fetched_at FROM placements WHERE store_id=? AND product_id=?').bind(storeId, productId).first();
  if (cached && now - cached.fetched_at < PLACEMENT_TTL) return JSON.parse(cached.payload);
  const budget = await env.DB.prepare(`INSERT INTO budget(day,count) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET count=count+1 WHERE count<2000 RETURNING count`)
    .bind('placements-' + new Date(now).toISOString().slice(0,10)).first();
  if (!budget) throw Object.assign(new Error('Placering kan inte hämtas just nu. Se Systembolaget.'), {status:429});
  const value = await fetchPlacement({storeId, productId, key:env.SYSTEMBOLAGET_API_KEY, fetchImpl, now});
  await env.DB.prepare('INSERT INTO placements(store_id,product_id,payload,fetched_at) VALUES(?,?,?,?) ON CONFLICT(store_id,product_id) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at')
    .bind(storeId, productId, JSON.stringify(value), now).run();
  return value;
}
