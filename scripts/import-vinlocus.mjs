import { fileURLToPath } from 'node:url';
import { ReviewStore } from '../lib/review-store.mjs';
import { importReviews } from '../lib/import-reviews.mjs';

const args = process.argv.slice(2);
function options(args) {
  const result = { maxPages: 3, pageSize: 50, fresh: false,
    db: fileURLToPath(new URL('../data/vinlocus.sqlite', import.meta.url)) };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--new') result.fresh = true;
    else if (arg === '--retry-invalid') result.retryInvalid = true;
    else if (arg === '--all') result.maxPages = Infinity;
    else if (arg === '--status') result.status = true;
    else if (arg === '--help') result.help = true;
    else if (arg === '--concurrency') {
      const value = Number(args[++i]);
      if (!Number.isInteger(value) || value < 1 || value > 3) throw new Error('--concurrency måste vara 1, 2 eller 3.');
      result.concurrency = value;
    }
    else if (arg === '--max-pages' || arg === '--page-size') {
      const value = Number(args[++i]);
      if (!Number.isSafeInteger(value) || value < 1 || (arg === '--page-size' && value > 100)) {
        throw new Error(`Ogiltigt värde för ${arg}.`);
      }
      result[arg === '--max-pages' ? 'maxPages' : 'pageSize'] = value;
    } else if (arg === '--db') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('--db behöver en sökväg.');
      result.db = args[++i];
    } else throw new Error(`Okänt argument: ${arg}. Använd --help.`);
  }
  return result;
}

let store;
try {
  const opts = options(args);
  if (opts.help) {
    console.log(`Vinlocus → lokal SQLite (ingen API-nyckel behövs)

npm run import:vinlocus                       Hämta högst 3 nya sidor; fortsätt befintlig import
npm run import:vinlocus -- --max-pages 5       Hämta högst 5 nya sidor
npm run import:vinlocus -- --all               Fortsätt tills hela registret är hämtat
npm run import:vinlocus -- --status            Visa lokal status, inga nätanrop
npm run import:vinlocus -- --new               Börja en ny generation; behåll tidigare data
npm run import:vinlocus -- --retry-invalid     Försök igen efter undersökt fel; kontrollera gränssidor

--page-size 50   Poster per sida (samma värde krävs vid återupptagning)
--concurrency 1  Högst 1–3 samtidiga läsanrop; starter ligger minst 750 ms isär
--db SÖKVÄG      Alternativ databas; standard data/vinlocus.sqlite

Ctrl+C avslutar efter pågående sida. Sidan och checkpointen sparas i samma transaktion.
Importen gör normalt ett anrop åt gången med minst 750 ms mellan anropens starter.`);
  } else {
    store = new ReviewStore(opts.db);
    if (opts.status) console.log(JSON.stringify(store.summary(), null, 2));
    else {
      let stop = false;
      const onStop = () => { stop = true; console.log('Avslutar efter pågående sida; redan sparade sidor behålls.'); };
      process.on('SIGINT', onStop);
      process.on('SIGTERM', onStop);
      try {
        const result = await importReviews({ store, ...opts, shouldStop: () => stop,
          onProgress: s => { if (s.savedPages % 10 === 0) console.log(`Behandlat ${s.processedRecords}/${s.expectedTotal} källposter · ${s.savedReviews} unika bedömningar · nästa offset ${s.nextOffset}`); },
        });
        console.log(JSON.stringify({ database: opts.db, ...result }, null, 2));
      } finally {
        process.off('SIGINT', onStop); process.off('SIGTERM', onStop);
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { store?.close(); }
