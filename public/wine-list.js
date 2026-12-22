const fold = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// For broad store price ranges, reserve half of the rail for SEK 0–500.
export const priceMidpoint = ceiling => ceiling > 1000 ? 500 : ceiling / 2;
export function priceToPosition(price, ceiling) {
  const mid = priceMidpoint(ceiling), value = Math.max(0, Math.min(ceiling, price));
  return value <= mid ? value / mid / 2 : .5 + (value - mid) / (ceiling - mid) / 2;
}
export function positionToPrice(position, ceiling) {
  const mid = priceMidpoint(ceiling), value = Math.max(0, Math.min(1, position));
  return Math.round(value <= .5 ? value * 2 * mid : mid + (value - .5) * 2 * (ceiling - mid));
}
// Zero is ambiguous upstream: it can mean either a negative or no assessment.
// Apply this at display time too, so older saved snapshots need no reimport.
export function visibleValueRating(rating) {
  const value = rating?.value;
  return value && [1, 2, 3].includes(value.code) ? value : null;
}
export function visibleGrapes(wine) {
  if (Array.isArray(wine.grapes) && wine.grapes.length) return wine.grapes;
  return wine.rating?.sameVintage && Array.isArray(wine.rating.grapes) ? wine.rating.grapes : [];
}
const grapeKey = name => name.normalize('NFC').trim().toLowerCase();
export function grapeOptions(wines) {
  const options = new Map();
  for (const wine of wines) {
    for (const name of visibleGrapes(wine)) {
      const key = grapeKey(name);
      if (!options.has(key)) options.set(key, name);
    }
  }
  return [...options].sort((a, b) => a[1].localeCompare(b[1], 'sv'));
}
function categoryKey(value) {
  const name = (value ?? '').toLowerCase();
  if (name.includes('mousserande')) return 'sparkling';
  if (name.includes('rosé')) return 'rose';
  if (name.includes('rött')) return 'red';
  if (name.includes('vitt')) return 'white';
  return 'other';
}

export function selectWines(wines, { query = '', category = 'all', priceMin = 0, priceMax = Infinity, rated = false,
  sameVintage = false, organic = false, value = 'all', size = 'all', grape = '', sort = 'rating' } = {}) {
  const search = fold(query.trim());
  const selectedGrape = grapeKey(grape);
  return wines.filter(w =>
    (category === 'all' || categoryKey(w.category) === category)
    && w.price >= priceMin && w.price <= priceMax
    && (size === 'all' || (size === '750' && w.volume === 750)
      || (size === '750-plus' && w.volume >= 750)
      || (size === 'small' && w.volume > 0 && w.volume < 750))
    && (!rated || w.rating)
    && (!sameVintage || w.rating?.sameVintage)
    && (!organic || w.organic)
    && (value === 'all' || visibleValueRating(w.rating)?.code === Number(value))
    && (!selectedGrape || visibleGrapes(w).some(name => grapeKey(name) === selectedGrape))
    && (!search || fold([w.name, w.subtitle, w.country, w.region, w.producer, w.number, w.shortNumber].filter(Boolean).join(' ')).includes(search))
  ).sort((a, b) => {
    if (sort === 'price-asc') return a.price - b.price;
    if (sort === 'price-desc') return b.price - a.price;
    if (sort === 'name') return a.name.localeCompare(b.name, 'sv');
    return (b.rating?.points ?? -1) - (a.rating?.points ?? -1) || a.price - b.price;
  });
}
