import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchProduct, articleReference } from '../lib/match.mjs';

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
test('empty and nonnumeric article references cannot create a match', () => {
  assert.equal(articleReference({ wineBottleExternalLink: { text: 'Nätvin' } }), null);
  assert.equal(articleReference({}), null);
});
