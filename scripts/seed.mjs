import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { enrich } from '../lib/sources.mjs';
import { matchProduct } from '../lib/match.mjs';

const input = JSON.parse(await readFile(new URL('../probe-results/systembolaget-store-0165-page-1.json', import.meta.url)));
const { reviews, failures } = await enrich(input.products);
const snapshot = {
  store: { id: '0165', label: 'Butik 0165' },
  // The source snapshot was captured during the API probe on this date.
  fetchedAt: '2026-11-09T21:15:00.000Z',
  reviewedAt: new Date().toISOString(),
  total: input.metadata.docCount,
  pagesLoaded: [1],
  totalPages: input.metadata.totalPages,
  failures,
  wines: input.products.map(p => matchProduct(p, reviews)),
};
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/snapshot.json', import.meta.url), JSON.stringify(snapshot, null, 2));
console.log(JSON.stringify({ products: snapshot.wines.length, rated: snapshot.wines.filter(w => w.rating).length, conflicts: snapshot.wines.reduce((n,w) => n+w.conflicts,0), failedLookups: failures.length }));
