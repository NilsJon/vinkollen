import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeStores, searchStores, storeFiles, validateStoreId } from '../lib/stores.mjs';
import { fetchCatalog, syncStore } from '../lib/catalog.mjs';

test('store directory excludes agents and blocked stores but preserves leading zeroes', () => {
  const stores = normalizeStores({ siteSearchResults: [
    { siteId:'0102', displayName:'Fältöversten', city:'STOCKHOLM', streetAddress:'Karlaplan 13', isAgent:false },
    { siteId:'0103', displayName:'Ombud', isAgent:true },
    { siteId:'0104', displayName:'Stängd', isBlocked:true },
  ] });
  assert.deepEqual(stores.map(s=>s.id), ['0102']);
  assert.equal(searchStores(stores, 'faltOVERSTEN stockholm')[0].id, '0102');
  assert.equal(searchStores(stores, 'Karlaplan 13')[0].id, '0102');
  assert.equal(searchStores(stores, '0102')[0].label, 'Fältöversten');
});
test('invalid store identifiers cannot become cache paths', () => {
  for (const value of ['../data', '102', 'abcd', '0165/..', '0165&size=999']) assert.throws(()=>validateStoreId(value));
  assert.equal(validateStoreId('0102'), '0102');
  assert.notEqual(storeFiles('0165').snapshotFile.href, storeFiles('0102').snapshotFile.href);
});
test('catalog metadata carries the selected store instead of hardcoded 0165', async () => {
  const storeInfo = { id:'0102', label:'Fältöversten', city:'STOCKHOLM' };
  const catalog = await fetchCatalog({ storeInfo, delayMs:0, fetchPage:async()=>({
    metadata:{docCount:0,totalPages:0,nextPage:-1},products:[],
  }) });
  assert.deepEqual(catalog.store, storeInfo);
});
test('cache for another store cannot be used to replace the selected store snapshot', async t => {
  const directory=await mkdtemp(join(tmpdir(),'vinkollen-stores-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const catalogFile=join(directory,'catalog.json'), snapshotFile=join(directory,'snapshot.json');
  await writeFile(catalogFile,JSON.stringify({store:{id:'0165'},products:[],complete:true,total:0}));
  await writeFile(snapshotFile,'{"previous":true}');
  await assert.rejects(syncStore({storeInfo:{id:'0102'},useSavedCatalog:true,catalogFile,snapshotFile}),/annan butik/);
  assert.equal(await readFile(snapshotFile,'utf8'),'{"previous":true}');
});
