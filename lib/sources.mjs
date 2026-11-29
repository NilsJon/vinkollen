import { validateStoreId } from './stores.mjs';
const BASE = 'https://api-extern.systembolaget.se/sb-api-ecommerce/v2/productsearch/search';
const reviewsCache = new Map();

export async function storePage(page = 1, sortDirection = 'Ascending', storeId = '0165') {
  validateStoreId(storeId);
  const key = process.env.SYSTEMBOLAGET_API_KEY;
  if (!key) throw new Error('Lägg till SYSTEMBOLAGET_API_KEY i .env för att hämta fler viner.');
  const query = new URLSearchParams({ page: String(page), size: '30', categoryLevel1: 'Vin', storeId, isInStoreAssortmentSearch: 'true', sortBy: 'Name', sortDirection });
  const response = await fetch(`${BASE}?${query}`, {
    headers: { 'Ocp-Apim-Subscription-Key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Systembolaget svarade med HTTP ${response.status}.`);
  const data = await response.json();
  if (!Array.isArray(data.products) || !data.metadata) throw new Error('Oväntat svar från Systembolaget.');
  return data;
}

export async function articleReviews(number) {
  if (!/^\d+$/.test(number)) return [];
  const cached = reviewsCache.get(number);
  if (cached && Date.now() - cached.time < 86400000) return cached.data;
  const results = [];
  for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
    const response = await fetch('https://www.munskankarna.se/umbraco/surface/winesearch/listwinebottles/', {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams({ query: number, pageIndex: String(pageIndex * 50), pageSize: '50', isAdvancedSearch: 'true', pointsMin: '0', priceMin: '0', isTypical: 'false', canBeStored: 'false' }),
    });
    if (!response.ok) throw new Error(`Vinlocus svarade med HTTP ${response.status}.`);
    const data = await response.json();
    if (!Array.isArray(data.result) || !Number.isFinite(data.total)) throw new Error('Oväntat svar från Vinlocus.');
    results.push(...data.result);
    if (results.length >= data.total) {
      reviewsCache.set(number, { time: Date.now(), data: results });
      return results;
    }
    if (!data.result.length) break;
  }
  throw new Error('Vinlocus-sökningen kunde inte hämtas fullständigt.');
}

export async function enrich(products) {
  const numbers = [...new Set(products.flatMap(p => [p.productNumberShort, p.productNumber]))];
  const all = [], failures = [];
  // Three requests at a time; repeated article numbers share the cache.
  let cursor = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (cursor < numbers.length) {
      const number = numbers[cursor++];
      try { all.push(...await articleReviews(number)); }
      catch { failures.push(number); }
    }
  }));
  const unique = [...new Map(all.map(r => [r.wineBottleUrl ?? JSON.stringify(r), r])).values()];
  return { reviews: unique, failures };
}
