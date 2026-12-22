export function storeId(value = '0165') {
  if (!/^\d{4}$/.test(value)) throw Object.assign(new Error('Butiksnumret måste bestå av fyra siffror.'), {status:400});
  return value;
}
const fold = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function searchStores(stores, query = '') {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  return stores.filter(s=>words.every(w=>fold(`${s.label} ${s.city} ${s.address} ${s.id}`).includes(w))).slice(0,30);
}
export function validatePage(data, expectedTotal = null) {
  const m = data?.metadata;
  if (!Array.isArray(data?.products) || !Number.isInteger(m?.docCount) || m.docCount < 0 || m.docCount > 10000
    || !Number.isInteger(m.totalPages) || Math.max(1,m.totalPages) !== Math.max(1,Math.ceil(m.docCount / 30))
    || (expectedTotal !== null && m.docCount !== expectedTotal)) throw new Error('Butikens sidindelning ändrades eller är ogiltig. Försök igen.');
  return m;
}
export async function fingerprint(products) {
  const bytes = new TextEncoder().encode(JSON.stringify(products.map(p=>[p.productId,p.productNumber])));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export function publicJob(row) {
  return row ? {...JSON.parse(row.state), storeId:row.store_id, running:row.status==='running', error:row.error ?? null, jobId:row.id}
    : {phase:'idle',running:false};
}
export const isD1QuotaError = error => /D1.*free tier daily row (?:read|write) limit/i.test(error.message??'');
