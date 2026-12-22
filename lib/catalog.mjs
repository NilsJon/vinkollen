import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { storePage } from './sources.mjs';
import { matchProduct } from './match.mjs';
import { validateStoreId, storeFiles } from './stores.mjs';

export const CATALOG_FILE = new URL('../data/store-0165.json', import.meta.url);
export const SNAPSHOT_FILE = new URL('../data/snapshot.json', import.meta.url);

export async function saveJson(filename, value) {
  const target = filename instanceof URL ? filename : pathToFileURL(resolve(filename));
  await mkdir(dirname(fileURLToPath(target)), { recursive: true });
  const temporary = new URL(target.href + '.' + randomUUID() + '.tmp');
  await writeFile(temporary, JSON.stringify(value, null, 2));
  await rename(temporary, target);
}

const productFields = ['productId', 'productNumber', 'productNumberShort', 'productNameBold',
  'productNameThin', 'producerName', 'country', 'originLevel1', 'categoryLevel2', 'price',
  'volume', 'vintage', 'isOrganic', 'grapes'];
function compactProduct(product) {
  return { ...Object.fromEntries(productFields.map(key => [key, product[key] ?? null])),
    images: product.images?.slice(0, 1).map(image => ({ imageUrl: image.imageUrl })) ?? [] };
}
const fingerprint = products => createHash('sha256').update(JSON.stringify(products.map(p => [p.productId, p.productNumber]))).digest('hex');

export async function fetchCatalog({ storeInfo = { id: '0165', label: 'Butik 0165' }, fetchPage, delayMs = 250, onProgress = () => {} } = {}) {
  validateStoreId(storeInfo.id);
  fetchPage ??= (page, direction) => storePage(page, direction, storeInfo.id);
  const startedAt = new Date().toISOString();
  const products = [], seen = new Set();
  let duplicateOccurrences = 0, pagesFetched = 0;
  let firstFingerprint, expectedTotal, totalPages;
  for (let page = 1; page <= (totalPages ?? 1); page++) {
    if (page > 1) await pause(delayMs);
    const data = await fetchPage(page);
    const meta = data.metadata;
    if (!meta || !Number.isInteger(meta.docCount) || meta.docCount < 0
      || !Number.isInteger(meta.totalPages) || meta.totalPages < 0 || !Array.isArray(data.products)) {
      throw new Error('Oväntad sidindelning från Systembolaget. Det tidigare butiksunderlaget behålls.');
    }
    if (page === 1) {
      expectedTotal = meta.docCount;
      totalPages = Math.max(1, meta.totalPages);
      if (totalPages !== Math.max(1, Math.ceil(expectedTotal / 30))) throw new Error('Systembolagets sidantal stämmer inte med produktantalet.');
      firstFingerprint = fingerprint(data.products);
    }
    if (meta.docCount !== expectedTotal || Math.max(1, meta.totalPages) !== totalPages) {
      throw new Error('Butikens sortiment ändrades under hämtningen. Försök igen.');
    }
    const expectedSize = Math.min(30, expectedTotal - (page - 1) * 30);
    if (data.products.length !== expectedSize || (page < totalPages && meta.nextPage !== page + 1)) {
      throw new Error('En produktsida saknas eller är ofullständig. Det tidigare butiksunderlaget behålls.');
    }
    for (const product of data.products) {
      if (typeof product.productId !== 'string' || typeof product.productNumber !== 'string') throw new Error('En produkt saknar identitet. Försök igen.');
      if (seen.has(product.productId)) { duplicateOccurrences++; continue; }
      seen.add(product.productId);
      products.push(compactProduct(product));
    }
    pagesFetched++;
    onProgress({ phase: 'catalog', loaded: products.length, total: expectedTotal, page, totalPages });
  }
  // Equal names can straddle a page boundary in a different order. Reconcile
  // with reverse name order rather than claiming missing products are present.
  for (let page = 1; products.length < expectedTotal && page <= totalPages; page++) {
    await pause(delayMs);
    const data = await fetchPage(page, 'Descending');
    if (data.metadata.docCount !== expectedTotal || Math.max(1, data.metadata.totalPages) !== totalPages
      || data.products.length !== Math.min(30, expectedTotal - (page - 1) * 30)) {
      throw new Error('Sortimentet ändrades vid kontrollhämtningen. Försök igen.');
    }
    for (const product of data.products) {
      if (typeof product.productId !== 'string' || typeof product.productNumber !== 'string') throw new Error('En produkt saknar identitet.');
      if (seen.has(product.productId)) { duplicateOccurrences++; continue; }
      seen.add(product.productId); products.push(compactProduct(product));
    }
    pagesFetched++;
    onProgress({ phase: 'catalog', loaded: products.length, total: expectedTotal, page, totalPages, reconciling: true });
  }
  if (products.length !== expectedTotal) throw new Error(`Hämtningen gav ${products.length} unika produkter av ${expectedTotal}. Tidigare underlag behålls.`);
  await pause(delayMs);
  const check = await fetchPage(1);
  if (check.metadata.docCount !== expectedTotal || fingerprint(check.products) !== firstFingerprint) {
    throw new Error('Första produktsidan ändrades under hämtningen. Försök igen.');
  }
  return { store: storeInfo, startedAt,
    fetchedAt: new Date().toISOString(), total: expectedTotal, totalPages, products,
    pagesFetched, duplicateOccurrences, complete: true };
}

export function matchCatalog(catalog, store) {
  const generation = store.latestComplete();
  if (!generation) throw new Error('Betygsregistret är inte färdigimporterat. Kör npm run import:vinlocus -- --all först.');
  if (!catalog.complete || catalog.products.length !== catalog.total) throw new Error('Butikens underlag är ofullständigt.');
  const wines = catalog.products.map(product => matchProduct(product,
    store.findByArticles([product.productNumberShort, product.productNumber], { importId: generation.id })));
  return {
    store: catalog.store, fetchedAt: catalog.fetchedAt, total: catalog.total,
    totalPages: catalog.totalPages,
    pagesLoaded: Array.from({ length: catalog.totalPages }, (_, i) => i + 1),
    storeComplete: true, ratingsComplete: true, failures: [],
    ratings: store.summary(generation.id), matchedAt: new Date().toISOString(),
    wines,
  };
}

export async function syncStore({ store, storeInfo = { id: '0165', label: 'Butik 0165' }, useSavedCatalog = false, onProgress = () => {},
  catalogFile, snapshotFile, fetchPage, delayMs } = {}) {
  const files = storeFiles(storeInfo.id);
  catalogFile ??= files.catalogFile;
  snapshotFile ??= files.snapshotFile;
  let catalog;
  if (useSavedCatalog) catalog = JSON.parse(await readFile(catalogFile));
  else {
    catalog = await fetchCatalog({ storeInfo, fetchPage, delayMs, onProgress });
    await saveJson(catalogFile, catalog);
  }
  if (catalog.store.id !== storeInfo.id) throw new Error('Det sparade underlaget tillhör en annan butik.');
  catalog.store = storeInfo;
  onProgress({ phase: 'matching', loaded: catalog.products.length, total: catalog.total });
  const snapshot = matchCatalog(catalog, store);
  await saveJson(snapshotFile, snapshot);
  return snapshot;
}
