import { createHash } from 'node:crypto';

export const IMPORT_QUERY = Object.freeze({
  query: '', category: '', country: '', year: '', grapeType: '', region: '',
  importer: '', producer: '', wineBottleActivityName: '', wineBottleActivityType: '',
  wineBottleActivityPublished: '', isTypical: 'false', canBeStored: 'false',
  pointsMin: '0', pointsMax: '', priceMin: '0', priceMax: '',
  isAdvancedSearch: 'true', sortOrder: 'Name asc',
});
export const IMPORT_CONFIG = { query: IMPORT_QUERY, projectionVersion: 2 };

// Only fields used for identity, matching and attribution are retained.
// Review text, images, flags and unrelated facets are deliberately not stored.
const FIELDS = [
  'wineBottleName', 'wineBottleProducerName', 'wineBottleYearName',
  'wineBottleVolume', 'wineBottleRatePoints', 'wineBottleActivityPublishDate',
  'wineBottleUrl', 'wineBottleRateCategorySymbol', 'wineBottlePrice',
];

export function compactReview(review) {
  const result = Object.fromEntries(FIELDS.map(key => [key, review[key] ?? null]));
  result.wineBottleExternalLink = { text: String(review.wineBottleExternalLink?.text ?? '').trim() };
  return result;
}

const hash = value => createHash('sha256').update(value).digest('hex');
export const reviewId = review => hash(JSON.stringify(compactReview(review)));
export const pageFingerprint = reviews => hash(JSON.stringify(reviews.map(reviewId)));

export async function vinlocusPage({ pageIndex, pageSize = 50, fetchImpl = fetch }) {
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || !Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error('Ogiltigt sidnummer eller sidstorlek.');
  }
  const response = await fetchImpl('https://www.munskankarna.se/umbraco/surface/winesearch/listwinebottles/', {
    method: 'POST', signal: AbortSignal.timeout(25000),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
    },
    // Despite its name, the upstream pageIndex is an item offset, not a page number.
    body: new URLSearchParams({ ...IMPORT_QUERY, pageIndex: String(pageIndex * pageSize), pageSize: String(pageSize) }),
  });
  if (!response.ok) throw new Error(`Vinlocus svarade med HTTP ${response.status}. Ingen ny sida sparades.`);
  const data = await response.json();
  if (!Array.isArray(data.result) || !Number.isInteger(data.total) || data.total < 0
    || data.result.some(r => !r || typeof r.wineBottleName !== 'string')) {
    throw new Error('Oväntat svar från Vinlocus. Ingen ny sida sparades.');
  }
  return { total: data.total, reviews: data.result.map(compactReview) };
}
