import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchProduct, articleReference, valueAssessment, tastingPrice } from '../lib/match.mjs';
import { compactReview, reviewId } from '../lib/vinlocus.mjs';

const product = { productId: '1', productNumber: '213801', productNumberShort: '2138', productNameBold: "d’Arenberg", productNameThin: 'The Stump Jump', producerName: "d’Arenberg", volume: 750, vintage: '2025' };
const review = { wineBottleExternalLink: { text: '2138' }, wineBottleName: "d’Arenberg The Stump Jump", wineBottleProducerName: "d’Arenberg", wineBottleVolume: '75', wineBottleYearName: '2025', wineBottleRatePoints: 15, wineBottleActivityPublishDate: '2026-01-01', wineBottleUrl: '/sv/vinlocus/test' };

test('exact identity and package gives a rating for the same vintage', () => {
  const result = matchProduct(product, [review]);
  assert.equal(result.rating.points, 15);
  assert.equal(result.rating.sameVintage, true);
});
test('observed conflicting article identity never inherits a rating', () => {
  const result = matchProduct(product, [{ ...review, wineBottleName: 'Urlar Pinot Noir', wineBottleProducerName: 'Urlar', wineBottleYearName: '2018' }]);
  assert.equal(result.rating, null);
  assert.equal(result.conflicts, 1);
});
test('short article reference does not transfer a bottle rating to a box', () => {
  assert.equal(matchProduct({ ...product, volume: 3000 }, [review]).rating, null);
});
test('similar names with different grapes cannot share a rating', () => {
  const p = { ...product, productNameBold: 'Example Estate', productNameThin: 'Pinot Noir' };
  const r = { ...review, wineBottleName: 'Example Estate Pinot Gris' };
  assert.equal(matchProduct(p, [r]).rating, null);
});
test('full article reference does not match another packaging code', () => {
  assert.equal(matchProduct(product, [{ ...review, wineBottleExternalLink: { text: '213808' } }]).rating, null);
});
test('older vintage is marked, and exact vintage takes priority over a newer review', () => {
  const older = { ...review, wineBottleYearName: '2024', wineBottleRatePoints: 18, wineBottleActivityPublishDate: '2026-10-01' };
  assert.equal(matchProduct(product, [older]).rating.sameVintage, false);
  assert.equal(matchProduct(product, [older, review]).rating.points, 15);
});
test('missing vintage is not treated as an exact match', () => {
  assert.equal(matchProduct({ ...product, vintage: '' }, [{ ...review, wineBottleYearName: '' }]).rating.sameVintage, false);
});
test('source year zero is displayed as missing, not as a matching vintage', () => {
  const result = matchProduct({ ...product, vintage: '0' }, [{ ...review, wineBottleYearName: '0' }]);
  assert.equal(result.vintage, null);
  assert.equal(result.rating.vintage, null);
  assert.equal(result.rating.sameVintage, false);
});
test('grapes are retained from the catalog and only from a review for the same vintage', () => {
  const raw = { ...review, wineBottleRawMaterials: '[{"name":"grenache","percentage":70},{"name":"syrah","percentage":30}]' };
  const saved = compactReview(raw);
  assert.deepEqual(saved.wineBottleGrapes, ['grenache', 'syrah']);
  assert.deepEqual(compactReview(saved), saved);
  assert.equal(reviewId(raw), reviewId(review));

  const current = matchProduct({ ...product, grapes: [' Shiraz ', 'shiraz', null, ''] }, [saved]);
  assert.deepEqual(current.grapes, ['Shiraz']);
  assert.deepEqual(current.rating.grapes, ['grenache', 'syrah']);
  assert.equal(matchProduct({ ...product, vintage: '2024' }, [saved]).rating.grapes, undefined);
  assert.equal(matchProduct({ ...product, vintage: '' }, [saved]).rating.grapes, undefined);
  assert.equal(matchProduct(product, [{ ...raw, wineBottleRawMaterials: '[invalid' }]).rating.grapes, undefined);
});
test('empty and nonnumeric article references cannot create a match', () => {
  assert.equal(articleReference({ wineBottleExternalLink: { text: 'Nätvin' } }), null);
  assert.equal(articleReference({}), null);
});
test('price-value symbols preserve zero and do not turn missing values into a negative rating', () => {
  assert.equal(valueAssessment(0).label, 'Ej prisvärt');
  assert.equal(valueAssessment(1).label, 'Prisvärt');
  assert.equal(valueAssessment(2).label, 'Mer än prisvärt');
  assert.equal(valueAssessment(3).label, 'Fynd');
  for (const value of [null, undefined, -1, 4, '3']) assert.equal(valueAssessment(value), null);
});
test('value assessment and historical price come from the same selected vintage review', () => {
  const older = { ...review, wineBottleYearName:'2024', wineBottleRateCategorySymbol:3, wineBottlePrice:'99' };
  const current = { ...review, wineBottleRateCategorySymbol:1, wineBottlePrice:'159,50' };
  const result = matchProduct(product,[older,current]);
  assert.equal(result.rating.value.label,'Prisvärt');
  assert.equal(result.rating.reviewedPrice,159.5);
  assert.equal(matchProduct(product,[review]).rating.value,null);
});
test('tasting prices distinguish grouped thousands from decimal öre', () => {
  assert.equal(tastingPrice('2,649'), 2649);
  assert.equal(tastingPrice('1.424'), 1424);
  assert.equal(tastingPrice('159,50'), 159.5);
  assert.equal(tastingPrice('159.50'), 159.5);
  assert.equal(tastingPrice('2 649'), 2649);
  for (const value of [null, '', 'gratis', 'Infinity', '-99', '0']) assert.equal(tastingPrice(value), null);
});
