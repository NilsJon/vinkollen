// Only fields used for identity, matching, attribution and display are retained.
// Review text, images, flags and unrelated facets are deliberately not stored.
const FIELDS = [
  'wineBottleName', 'wineBottleProducerName', 'wineBottleYearName',
  'wineBottleVolume', 'wineBottleRatePoints', 'wineBottleActivityPublishDate',
  'wineBottleUrl', 'wineBottleRateCategorySymbol', 'wineBottlePrice',
];

export function grapeNames(values) {
  if (!Array.isArray(values)) return [];
  const names = new Map();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const name = value.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (name && !names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

export function reviewGrapes(review) {
  if (Array.isArray(review.wineBottleGrapes)) return grapeNames(review.wineBottleGrapes);
  const raw = review.wineBottleRawMaterials;
  if (typeof raw !== 'string' || !raw.trimStart().startsWith('[')) return [];
  try {
    const materials = JSON.parse(raw);
    return Array.isArray(materials) ? grapeNames(materials.map(material => material?.name)) : [];
  } catch { return []; }
}

export function compactReview(review) {
  const result = Object.fromEntries(FIELDS.map(key => [key, review[key] ?? null]));
  result.wineBottleExternalLink = { text: String(review.wineBottleExternalLink?.text ?? '').trim() };
  const grapes = reviewGrapes(review);
  if (grapes.length) result.wineBottleGrapes = grapes;
  return result;
}

