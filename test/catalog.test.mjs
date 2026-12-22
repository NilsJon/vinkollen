import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchCatalog, matchCatalog, syncStore } from '../lib/catalog.mjs';
import { selectWines } from '../public/wine-list.js';

const product = n => ({ productId: String(n), productNumber: `${n}01`, productNumberShort: String(n),
  productNameBold: `Estate ${n}`, productNameThin: 'Red', producerName: `Estate ${n}`,
  categoryLevel2: 'Rött vin', price: 100 + n, volume: 750, vintage: '2024', grapes: ['Barbera'] });
const fixture = count => async (page, direction) => {
  let all = Array.from({ length: count }, (_, i) => product(i + 1));
  if (direction === 'Descending') all.reverse();
  return { metadata: { docCount: count, totalPages: Math.ceil(count / 30),
    nextPage: page < Math.ceil(count / 30) ? page + 1 : -1 },
    products: all.slice((page - 1) * 30, page * 30) };
};

test('whole-store fetch follows all pages and verifies first-page identity', async () => {
  const calls = [];
  const catalog = await fetchCatalog({ delayMs: 0, fetchPage: async (page, direction) => {
    calls.push(page); return fixture(61)(page, direction);
  } });
  assert.deepEqual(calls, [1, 2, 3, 1]);
  assert.equal(catalog.complete, true);
  assert.equal(catalog.products.length, 61);
  assert.deepEqual(catalog.products[0].grapes, ['Barbera']);
});

test('equal-name pagination overlap is reconciled using reverse order', async () => {
  const catalog = await fetchCatalog({ delayMs: 0, fetchPage: async (page, direction) => {
    const data = await fixture(61)(page, direction);
    if (page === 2 && direction !== 'Descending') data.products[0] = product(30);
    return data;
  } });
  assert.equal(catalog.products.length, 61);
  assert.equal(new Set(catalog.products.map(p => p.productId)).size, 61);
  assert.equal(catalog.pagesFetched, 5);
  assert.ok(catalog.duplicateOccurrences > 0);
});

test('unrecoverable missing product prevents a whole-store coverage claim', async () => {
  await assert.rejects(fetchCatalog({ delayMs: 0, fetchPage: async page => {
    const data = await fixture(31)(page);
    if (page === 2) data.products = [product(30)];
    return data;
  } }), /30 unika produkter av 31/);
});

test('changing store total aborts instead of silently merging different catalogs', async () => {
  await assert.rejects(fetchCatalog({ delayMs: 0, fetchPage: async page => {
    const data = await fixture(31)(page);
    if (page === 2) data.metadata.docCount++;
    return data;
  } }), /ändrades/);
});

test('whole-store matching uses only the complete local registry', async () => {
  const catalog = await fetchCatalog({ delayMs: 0, fetchPage: fixture(31) });
  const lookedUp = [];
  const store = {
    latestComplete: () => ({ id: 7 }), summary: id => ({ id, savedReviews: 200 }),
    findByArticles: (numbers, opts) => {
      lookedUp.push(opts.importId);
      if (numbers[0] !== '31') return [];
      return [{ wineBottleName: 'Estate 31 Red', wineBottleProducerName: 'Estate 31',
        wineBottleExternalLink: { text: '31' }, wineBottleVolume: '75', wineBottleYearName: '2024', wineBottleRatePoints: 19 }];
    },
  };
  const snapshot = matchCatalog(catalog, store);
  assert.equal(snapshot.storeComplete, true);
  assert.equal(snapshot.ratingsComplete, true);
  assert.equal(snapshot.wines.length, 31);
  assert.equal(snapshot.wines.at(-1).rating.points, 19);
  assert.deepEqual([...new Set(lookedUp)], [7]);
  assert.throws(() => matchCatalog(catalog, { latestComplete: () => null }), /inte färdigimporterat/);
});

test('failed refresh preserves the previously published snapshot on disk', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vinkollen-catalog-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotFile = join(directory, 'snapshot.json');
  const catalogFile = join(directory, 'catalog.json');
  await writeFile(snapshotFile, '{"previous":true}');
  await assert.rejects(syncStore({ store: { latestComplete: () => null },
    fetchPage: fixture(1), delayMs: 0, snapshotFile, catalogFile }), /inte färdigimporterat/);
  assert.equal(await readFile(snapshotFile, 'utf8'), '{"previous":true}');
});

test('sorting includes products beyond the first displayed forty cards', () => {
  const wines = Array.from({ length: 101 }, (_, i) => ({ name: `Wine ${i}`, price: 100,
    rating: { points: i === 100 ? 20 : 10, sameVintage: i !== 100 } }));
  const result = selectWines(wines);
  assert.equal(result[0].name, 'Wine 100');
  assert.equal(result.slice(0, 40).length, 40);
  assert.equal(selectWines(wines, { sameVintage: true }).length, 100);
  assert.equal(wines[0].name, 'Wine 0'); // Does not mutate cached input order.
});
