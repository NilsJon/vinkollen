import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {ReviewStore} from '../lib/review-store.mjs';
const sql=value=>"'"+String(value).replaceAll("'","''")+"'";
const dir=new URL('../data/cloudflare/',import.meta.url);
await mkdir(dir,{recursive:true});
const store=new ReviewStore(new URL('../data/vinlocus.sqlite',import.meta.url).pathname);
try {
 const generation=store.latestComplete();
 if(!generation) throw new Error('Ett komplett lokalt betygsregister saknas.');
 const summary=store.summary(generation.id);
 const directory=JSON.parse(await readFile(new URL('../data/stores.json',import.meta.url)));
 const lines=[`INSERT OR REPLACE INTO meta(key,payload) VALUES('directory',${sql(JSON.stringify(directory))});`];
 const reviews=store.db.prepare('SELECT id,article_number,payload FROM reviews WHERE import_id=? AND article_number IS NOT NULL').all(generation.id);
 for(const row of reviews) lines.push(`INSERT OR IGNORE INTO reviews(generation,id,article,payload) VALUES(${generation.id},${sql(row.id)},${sql(row.article_number)},${sql(row.payload)});`);
 let snapshots=0,products=0;
 for(const file of await readdir(new URL('../data/snapshots/',import.meta.url))) {
  if(!/^\d{4}\.json$/.test(file)) continue;
  const value=JSON.parse(await readFile(new URL('../data/snapshots/'+file,import.meta.url)));
  if(!value.storeComplete||!value.ratingsComplete||value.wines.length!==value.total||value.ratings.id!==generation.id) continue;
  const jobId=`seed-${generation.id}-${value.store.id}-${Date.parse(value.fetchedAt)}`;
  for(const wine of value.wines) lines.push(`INSERT OR IGNORE INTO items(job_id,product_id,payload) VALUES(${sql(jobId)},${sql(wine.id)},${sql(JSON.stringify(wine))});`);
  const {wines,...metadata}=value;
  lines.push(`INSERT OR REPLACE INTO snapshots(store_id,job_id,payload) VALUES(${sql(value.store.id)},${sql(jobId)},${sql(JSON.stringify(metadata))});`);
  snapshots++;products+=wines.length;
 }
 lines.push(`INSERT OR REPLACE INTO meta(key,payload) VALUES('registry',${sql(JSON.stringify(summary))});`);
 await writeFile(new URL('seed.sql',dir),lines.join('\n')+'\n');
 console.log(JSON.stringify({file:'data/cloudflare/seed.sql',reviews:reviews.length,snapshots,products}));
} finally {store.close();}
