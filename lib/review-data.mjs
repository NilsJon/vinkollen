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

