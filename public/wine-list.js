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
function categoryKey(value) {
  const name = (value ?? '').toLowerCase();
  if (name.includes('mousserande')) return 'sparkling';
  if (name.includes('rosé')) return 'rose';
  if (name.includes('rött')) return 'red';
  if (name.includes('vitt')) return 'white';
  return 'other';
}

export function selectWines(wines, { query = '', category = 'all', priceMin = 0, priceMax = Infinity, rated = false,
  sameVintage = false, organic = false, value = 'all', size = 'all', sort = 'rating' } = {}) {
  const search = fold(query.trim());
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
    && (!search || fold([w.name, w.subtitle, w.country, w.region, w.producer, w.number, w.shortNumber].filter(Boolean).join(' ')).includes(search))
  ).sort((a, b) => {
    if (sort === 'price-asc') return a.price - b.price;
    if (sort === 'price-desc') return b.price - a.price;
    if (sort === 'name') return a.name.localeCompare(b.name, 'sv');
    return (b.rating?.points ?? -1) - (a.rating?.points ?? -1) || a.price - b.price;
  });
}
