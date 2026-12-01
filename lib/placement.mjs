export const PLACEMENT_TTL = 6 * 60 * 60 * 1000;

export async function fetchPlacement({storeId, productId, key, fetchImpl = fetch, now = Date.now()}) {
  if (!/^\d{4}$/.test(storeId) || !/^\d{1,32}$/.test(productId)) throw new Error('Ogiltig butik eller produkt.');
  const response = await fetchImpl(`https://api-extern.systembolaget.se/sb-api-ecommerce/v1/stockbalance/store/${storeId}/${productId}/`, {
    headers: {...(key ? {'Ocp-Apim-Subscription-Key': key} : {}), Accept: 'application/json'}, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Butiksplacering kunde inte hämtas.');
  const value = await response.json();
  if (String(value.storeId) !== storeId || String(value.productId) !== productId) throw new Error('Placeringen tillhör en annan butik eller produkt.');
  // Systembolaget displays the first two parts of shelf (section-shelf-position).
  const parts = typeof value.shelf === 'string' ? value.shelf.trim().split('-') : [];
  const valid = parts.length >= 2 && parts.slice(0, 2).every(part => /^[\p{L}\p{N}]{1,8}$/u.test(part));
  return {storeId, productId, section: valid ? parts[0] : null, shelf: valid ? parts[1] : null, fetchedAt: new Date(now).toISOString()};
}
