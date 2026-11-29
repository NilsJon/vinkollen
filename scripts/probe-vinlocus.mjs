import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { vinlocusPage, pageFingerprint, reviewId } from '../lib/vinlocus.mjs';
import { articleReference } from '../lib/match.mjs';

const pages = [], seen = new Set();
for (const pageIndex of [0, 1, 2, 0]) {
  const page = await vinlocusPage({ pageIndex });
  const duplicates = page.reviews.filter(r => seen.has(reviewId(r))).length;
  const summary = { pageIndex, upstreamOffset: pageIndex * 50, total: page.total, count: page.reviews.length,
    numericReferences: page.reviews.filter(r => articleReference(r)).length,
    fingerprint: pageFingerprint(page.reviews),
    overlapWithEarlierPages: duplicates,
    first: page.reviews[0]?.wineBottleName,
    last: page.reviews.at(-1)?.wineBottleName,
  };
  pages.push(summary);
  page.reviews.forEach(r => seen.add(reviewId(r)));
  console.log(JSON.stringify(summary));
  await pause(500);
}
const report = {
  testedAt: new Date().toISOString(), sortOrder: 'Name asc', requestedPageSize: 50,
  firstPageRepeatStable: pages[0].fingerprint === pages[3].fingerprint,
  totalStable: pages.every(p => p.total === pages[0].total), pages,
};
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/vinlocus-probe.json', import.meta.url), JSON.stringify(report, null, 2));
if (!report.firstPageRepeatStable || !report.totalStable || pages.slice(0,3).some(p => p.overlapWithEarlierPages)) process.exitCode = 1;
