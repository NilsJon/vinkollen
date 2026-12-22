import { grapeNames, reviewGrapes } from './review-data.mjs';

const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ignored = new Set(['vin', 'wine', 'wines', 'de', 'la', 'le', 'les', 'du', 'di', 'the', 'organic', 'bio', 'ab']);
const tokens = value => new Set(normalize(value).split(' ').filter(t => t.length > 2 && !ignored.has(t)));
const vintageYear = value => /^\d{4}$/.test(String(value ?? '').trim()) && Number(value) > 0 ? String(value).trim() : null;
export function valueAssessment(symbol) {
  const labels = ['Ej prisvärt', 'Prisvärt', 'Mer än prisvärt', 'Fynd'];
  return Number.isInteger(symbol) && symbol >= 0 && symbol <= 3 ? { code: symbol, label: labels[symbol] } : null;
}
export function tastingPrice(value) {
  if (value == null) return null;
  let text = String(value).trim().replace(/[\s\u00a0]/g, '');
  // Vinlocus uses comma-grouped thousands ("2,649"); also accept decimal öre.
  if (/^\d{1,3}([,.]\d{3})+$/.test(text)) text = text.replace(/[,.]/g, '');
  else if (/^\d+([,.]\d{1,2})?$/.test(text)) text = text.replace(',', '.');
  else return null;
  const price = Number(text);
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function articleReference(review) {
  const value = String(review.wineBottleExternalLink?.text ?? '').trim();
  return /^\d+$/.test(value) ? value : null;
}

export function identityMatches(product, review) {
  const name = normalize(`${product.productNameBold} ${product.productNameThin ?? ''}`);
  const reviewed = normalize(review.wineBottleName);
  if (name && reviewed && name === reviewed) return true;
  const a = tokens(name), b = tokens(reviewed);
  const common = [...a].filter(t => b.has(t));
  const producer = normalize(product.producerName);
  const reviewProducer = normalize(review.wineBottleProducerName);
  const sameProducer = producer.length > 4 && producer === reviewProducer;
  const contained = common.length === a.size || common.length === b.size;
  return contained && ((common.length >= 2 && common.length / Math.max(a.size, b.size) >= .6)
    || (sameProducer && common.length >= 1 && common.length / Math.max(a.size, b.size) >= .5));
}

export function matchProduct(product, reviews) {
  const vintage = vintageYear(product.vintage);
  let conflicts = 0;
  const candidates = reviews.filter(review => {
    const number = articleReference(review);
    if (!number || ![product.productNumber, product.productNumberShort].includes(number)) return false;
    // A short reference does not identify a package. Never shorten a full reference.
    const volumeCl = Number(String(review.wineBottleVolume ?? '').replace(',', '.'));
    if (!identityMatches(product, review) || !volumeCl || Math.abs(volumeCl * 10 - product.volume) > 1) {
      conflicts++;
      return false;
    }
    return Number.isFinite(review.wineBottleRatePoints);
  }).sort((a, b) => {
    const exactA = vintage && vintageYear(a.wineBottleYearName) === vintage;
    const exactB = vintage && vintageYear(b.wineBottleYearName) === vintage;
    return Number(exactB) - Number(exactA)
      || String(b.wineBottleActivityPublishDate).localeCompare(String(a.wineBottleActivityPublishDate));
  });
  const review = candidates[0];
  const reviewPath = review?.wineBottleUrl;
  const reviewedVintage = vintageYear(review?.wineBottleYearName);
  const sameVintage = vintage !== null && reviewedVintage === vintage;
  const grapes = grapeNames(product.grapes);
  const reviewedGrapes = review && sameVintage ? reviewGrapes(review) : [];
  return {
    id: product.productId,
    number: product.productNumber,
    shortNumber: product.productNumberShort,
    name: product.productNameBold,
    subtitle: product.productNameThin,
    producer: product.producerName,
    country: product.country,
    region: product.originLevel1,
    category: product.categoryLevel2,
    price: product.price,
    volume: product.volume,
    vintage,
    ...(grapes.length ? { grapes } : {}),
    organic: product.isOrganic,
    image: product.images?.[0]?.imageUrl ?? null,
    url: `https://www.systembolaget.se/${encodeURIComponent(product.productNumber)}`,
    rating: review ? {
      points: review.wineBottleRatePoints,
      vintage: reviewedVintage,
      sameVintage,
      ...(reviewedGrapes.length ? { grapes: reviewedGrapes } : {}),
      date: review.wineBottleActivityPublishDate,
      value: valueAssessment(review.wineBottleRateCategorySymbol),
      reviewedPrice: tastingPrice(review.wineBottlePrice),
      url: typeof reviewPath === 'string' && reviewPath.startsWith('/sv/vinlocus/')
        ? `https://www.munskankarna.se${reviewPath}` : 'https://www.munskankarna.se/sv/vinlocus/',
    } : null,
    conflicts,
  };
}
