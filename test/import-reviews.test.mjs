import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { ReviewStore } from '../lib/review-store.mjs';
import { importReviews } from '../lib/import-reviews.mjs';
import { vinlocusPage, compactReview } from '../lib/vinlocus.mjs';

const review = n => ({
  wineBottleName: `Example wine ${n}`, wineBottleProducerName: 'Example Estate',
  wineBottleYearName: '2024', wineBottleVolume: '75', wineBottleRatePoints: 15,
  wineBottleActivityPublishDate: '2026-01-01', wineBottleUrl: `/sv/vinlocus/wine-${n}`,
  wineBottleExternalLink: { text: String(n), link: 'not retained' },
  wineBottleRateText: 'Full review text should not be stored',
});
const fixture = total => async ({ pageIndex, pageSize }) => ({ total,
  reviews: Array.from({ length: Math.max(0, Math.min(pageSize, total - pageIndex * pageSize)) }, (_, i) => review(pageIndex * pageSize + i + 1)),
});
function setup(t) {
  const store = new ReviewStore(':memory:');
  t.after(() => store.close());
  const run = extra => importReviews({ store, pageSize: 2, delayMs: 0, ...extra });
  return { store, run };
}

test('upstream pagination uses record offsets, not ordinal page numbers', async () => {
  let sent;
  await vinlocusPage({ pageIndex: 2, pageSize: 50, fetchImpl: async (_url, options) => {
    sent = options.body;
    return { ok: true, json: async () => ({ total: 101, result: [review(101)] }) };
  } });
  assert.equal(sent.get('pageIndex'), '100');
  assert.equal(sent.get('sortOrder'), 'Name asc');
  assert.equal(sent.get('category'), '');
});

test('stored review projection excludes review text and unrelated fields', () => {
  const r = compactReview(review(1));
  assert.equal('wineBottleRateText' in r, false);
  assert.deepEqual(r.wineBottleExternalLink, { text: '1' });
});
test('review projection retains source price and value symbol including zero', () => {
  const r = compactReview({ ...review(1), wineBottleRateCategorySymbol:0, wineBottlePrice:'139' });
  assert.equal(r.wineBottleRateCategorySymbol,0);
  assert.equal(r.wineBottlePrice,'139');
});

test('bounded run resumes after its checkpoint without duplicating records', async t => {
  const { store, run } = setup(t);
  const fetchPage = fixture(5);
  const first = await run({ fetchPage, maxPages: 1 });
  assert.equal(first.status, 'paused');
  assert.equal(first.savedReviews, 2);
  assert.equal(first.nextOffset, 2);
  const requested = [];
  const second = await run({ fetchPage: async args => { requested.push(args.pageIndex); return fetchPage(args); }, maxPages: 1 });
  assert.deepEqual(requested, [0, 1]); // Recheck boundary, then fetch next page.
  assert.equal(second.savedReviews, 4);
  const final = await run({ fetchPage, maxPages: 10 });
  assert.equal(final.status, 'complete');
  assert.equal(final.savedReviews, 5);
  assert.equal(store.findByArticles(['1','5']).length, 2);
});
test('prefetched pages can finish out of order but checkpoints advance in source order', async t => {
  const { run } = setup(t);
  let active = 0, maximum = 0;
  const checkpoints = [];
  const result = await run({ maxPages:10, concurrency:3, fetchPage: async args => {
    active++; maximum = Math.max(maximum,active);
    await pause(args.pageIndex === 1 ? 15 : 1);
    active--;
    return fixture(10)(args);
  }, onProgress: state => checkpoints.push(state.nextOffset) });
  assert.equal(result.status,'complete');
  assert.deepEqual(checkpoints,[2,4,6,8,10]);
  assert.ok(maximum > 1 && maximum <= 3);
});
test('failed prefetched page leaves subsequent successful pages uncommitted', async t => {
  const { store, run } = setup(t);
  await assert.rejects(run({ maxPages:10, concurrency:3, fetchPage: async args => {
    if (args.pageIndex === 1) { await pause(10); throw new Error('Prefetch failed'); }
    return fixture(8)(args);
  } }),/Prefetch failed/);
  assert.equal(store.summary().savedReviews,2);
  assert.equal(store.summary().nextOffset,2);
  assert.equal(store.summary().status,'paused');
});

test('network failure keeps the last successfully committed page resumable', async t => {
  const { store, run } = setup(t);
  const fetchPage = fixture(4);
  await assert.rejects(run({ fetchPage: args => {
    if (args.pageIndex === 1) throw new Error('Temporary timeout');
    return fetchPage(args);
  } }), /Temporary timeout/);
  assert.equal(store.summary().status, 'paused');
  assert.equal(store.summary().savedReviews, 2);
  assert.equal(store.summary().nextOffset, 2);
  const final = await run({ fetchPage });
  assert.equal(final.status, 'complete');
  assert.equal(final.savedReviews, 4);
});

test('overlapping pages are rolled back and cannot mark the dataset complete', async t => {
  const { store, run } = setup(t);
  await assert.rejects(run({ fetchPage: async () => ({ total: 4, reviews: [review(1), review(2)] }) }), /upprepad sida/);
  assert.equal(store.summary().status, 'invalid');
  assert.equal(store.summary().savedReviews, 2);
  assert.equal(store.summary().savedPages, 1);
  assert.equal(store.findByArticles(['1']).length, 0); // Partial generations are hidden by default.
});

test('duplicate source entries within a page are counted but their rating is saved once', async t => {
  const { store, run } = setup(t);
  const result = await run({ fetchPage: async ({ pageIndex }) => ({ total: 3,
    reviews: pageIndex === 0 ? [review(1), review(1)] : [review(2)] }) });
  assert.equal(result.status, 'complete');
  assert.equal(result.processedRecords, 3);
  assert.equal(result.savedReviews, 2);
  assert.equal(result.duplicateRecords, 1);
  assert.equal(store.findByArticles(['1']).length, 1);
});

test('explicit retry of an investigated failure still validates saved boundaries', async t => {
  const { run } = setup(t);
  await assert.rejects(run({ fetchPage: async () => ({ total: 4, reviews: [review(1), review(2)] }) }));
  await assert.rejects(run({ fetchPage: fixture(4) }), /retry-invalid/);
  const result = await run({ fetchPage: fixture(4), retryInvalid: true });
  assert.equal(result.status, 'complete');
  assert.equal(result.savedReviews, 4);
});

test('changed first page is detected before appending to a resumed import', async t => {
  const { store, run } = setup(t);
  await run({ fetchPage: fixture(4), maxPages: 1 });
  await assert.rejects(run({ fetchPage: async () => ({ total: 4, reviews: [review(99), review(2)] }) }), /har ändrats/);
  assert.equal(store.summary().status, 'invalid');
  assert.equal(store.summary().savedReviews, 2);
});

test('changed total during import does not advance the checkpoint', async t => {
  const { store, run } = setup(t);
  await assert.rejects(run({ fetchPage: args => fixture(args.pageIndex ? 5 : 4)(args) }), /totalantal ändrades/);
  assert.equal(store.summary().nextOffset, 2);
  assert.equal(store.summary().status, 'invalid');
});

test('short page before the end is rejected instead of skipping missing records', async t => {
  const { store, run } = setup(t);
  await assert.rejects(run({ fetchPage: async () => ({ total: 4, reviews: [review(1)] }) }), /förväntade 2/);
  assert.equal(store.summary().savedReviews, 0);
  assert.equal(store.summary().nextOffset, 0);
});

test('new partial generation preserves the previous complete generation for readers', async t => {
  const { store, run } = setup(t);
  await run({ fetchPage: fixture(2) });
  const partial = await run({ fetchPage: fixture(4), fresh: true, maxPages: 1 });
  assert.equal(partial.status, 'paused');
  assert.equal(partial.id, 2);
  assert.equal(store.findByArticles(['1','2']).length, 2);
  assert.equal(store.get(1).status, 'complete');
});

test('failure of final boundary verification leaves a generation invalid', async t => {
  const { store, run } = setup(t);
  let calls = 0;
  await assert.rejects(run({ fetchPage: async () => ({ total: 2, reviews: ++calls === 1 ? [review(1),review(2)] : [review(1),review(3)] }) }), /har ändrats/);
  assert.equal(store.summary().status, 'invalid');
});

test('graceful stop finishes the current page and saves its checkpoint', async t => {
  const { run } = setup(t);
  let stop = false;
  const result = await run({ fetchPage: fixture(4), shouldStop: () => stop, onProgress: () => { stop = true; } });
  assert.equal(result.status, 'paused');
  assert.equal(result.savedReviews, 2);
});
