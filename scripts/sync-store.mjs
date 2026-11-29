import { fileURLToPath } from 'node:url';
import { ReviewStore } from '../lib/review-store.mjs';
import { fetchCatalog, saveJson, syncStore } from '../lib/catalog.mjs';
import { resolveStore, storeFiles, validateStoreId } from '../lib/stores.mjs';

const args = process.argv.slice(2);
const index = args.indexOf('--store');
let storeId = '0165';
if (index !== -1) { storeId = args[index + 1]; args.splice(index, 2); }
if (args.some(arg => !['--catalog-only', '--use-cache'].includes(arg)) || (args.includes('--catalog-only') && args.includes('--use-cache'))) {
  console.error('Använd npm run sync:store -- --store 0165 [--catalog-only | --use-cache]');
  process.exitCode = 1;
} else {
  let store;
  const progress = p => console.log(p.phase === 'catalog'
    ? `Butik ${storeId}: ${p.loaded}/${p.total} produkter · sida ${p.page}/${p.totalPages}`
    : `Matchar ${p.total} produkter mot det lokala betygsregistret…`);
  try {
    validateStoreId(storeId);
    const storeInfo = await resolveStore(storeId);
    if (args.includes('--catalog-only')) {
      const catalog = await fetchCatalog({ storeInfo, onProgress: progress });
      await saveJson(storeFiles(storeId).catalogFile, catalog);
      console.log(`Hela butiksunderlaget sparat: ${catalog.products.length} produkter.`);
    } else {
      store = new ReviewStore(fileURLToPath(new URL('../data/vinlocus.sqlite', import.meta.url)));
      const snapshot = await syncStore({ store, storeInfo, useSavedCatalog: args.includes('--use-cache'), onProgress: progress });
      console.log(JSON.stringify({ products: snapshot.wines.length,
        rated: snapshot.wines.filter(w => w.rating).length,
        sameVintage: snapshot.wines.filter(w => w.rating?.sameVintage).length,
        reviewsInRegistry: snapshot.ratings.savedReviews, storeComplete: snapshot.storeComplete,
      }, null, 2));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
  finally { store?.close(); }
}
