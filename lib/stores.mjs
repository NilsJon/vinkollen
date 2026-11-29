import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export function validateStoreId(value = '0165') {
  if (!/^\d{4}$/.test(value)) throw Object.assign(new Error('Butiksnumret måste bestå av fyra siffror.'), { status: 400 });
  return value;
}
export function normalizeStores(data) {
  if (!Array.isArray(data.siteSearchResults)) throw new Error('Oväntat svar från butikssökningen.');
  return data.siteSearchResults.filter(s => !s.isAgent && !s.isBlocked && /^\d{4}$/.test(s.siteId))
    .map(s => ({ id: s.siteId, label: s.displayName || s.alias || `Butik ${s.siteId}`,
      city: s.city ?? '', address: s.streetAddress ?? '' }))
    .sort((a,b) => a.city.localeCompare(b.city, 'sv') || a.label.localeCompare(b.label, 'sv'));
}
const fold = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function searchStores(stores, query = '') {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  return stores.filter(s => words.every(w => fold(`${s.label} ${s.city} ${s.address} ${s.id}`).includes(w))).slice(0, 30);
}
export function storeFiles(id) {
  validateStoreId(id);
  return { catalogFile: new URL(`../data/store-${id}.json`, import.meta.url),
    snapshotFile: new URL(`../data/snapshots/${id}.json`, import.meta.url) };
}
const directoryFile = new URL('../data/stores.json', import.meta.url);
let pending;
export async function getDirectory() {
  if (pending) return pending;
  pending = (async () => {
    let cached;
    try { cached = JSON.parse(await readFile(directoryFile)); } catch { /* Fetch below. */ }
    if (cached?.stores && (Date.now() - Date.parse(cached.fetchedAt) < 86400000 || !process.env.SYSTEMBOLAGET_API_KEY)) return cached;
    if (!process.env.SYSTEMBOLAGET_API_KEY) throw new Error('Lägg till API-nyckeln i .env för att hämta butikslistan.');
    try {
      const response = await fetch('https://api-extern.systembolaget.se/sb-api-ecommerce/v1/sitesearch/site?includePredictions=true', {
        headers: { 'Ocp-Apim-Subscription-Key': process.env.SYSTEMBOLAGET_API_KEY, Accept: 'application/json' }, signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`Butikssökningen svarade med HTTP ${response.status}.`);
      const directory = { fetchedAt: new Date().toISOString(), stores: normalizeStores(await response.json()) };
      if (!directory.stores.length) throw new Error('Butikslistan är tom.');
      await mkdir(new URL('../data/', import.meta.url), { recursive: true });
      const temporary = new URL(directoryFile.href + '.' + randomUUID() + '.tmp');
      await writeFile(temporary, JSON.stringify(directory)); await rename(temporary, directoryFile);
      return directory;
    } catch (error) { if (cached?.stores) return { ...cached, stale: true }; throw error; }
  })();
  try { return await pending; } finally { pending = null; }
}
export async function resolveStore(id) {
  validateStoreId(id);
  const directory = await getDirectory();
  const store = directory.stores.find(s => s.id === id);
  if (!store) throw Object.assign(new Error('Butiken finns inte i den aktuella butikslistan.'), { status: 404 });
  return store;
}
