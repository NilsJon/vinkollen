import { selectWines, visibleGrapes, grapeOptions, visibleValueRating, priceMidpoint, priceToPosition, positionToPrice } from './wine-list.js';
const $ = selector => document.querySelector(selector);
const mobileLayout = matchMedia('(max-width: 700px)');
const listControls = ['.toolbar', '#filters', '#notice', '.results-summary', '.more'];
const filterToggles = [...document.querySelectorAll('.filter-actions button')];
const filterOptions = $('.filter-options');
function showFilterOptions(activeToggle) {
  filterOptions.hidden = !activeToggle;
  for (const toggle of filterToggles) {
    const expanded = activeToggle === toggle;
    toggle.setAttribute('aria-expanded', String(expanded));
    document.getElementById(toggle.getAttribute('aria-controls')).hidden = !expanded;
  }
}
for (const toggle of filterToggles) toggle.addEventListener('click', () => {
  showFilterOptions(toggle.getAttribute('aria-expanded') === 'true' ? null : toggle);
});
$('#filters').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || filterOptions.hidden) return;
  event.preventDefault();
  const activeToggle = filterToggles.find(toggle => toggle.getAttribute('aria-expanded') === 'true');
  showFilterOptions(null);
  activeToggle?.focus();
});
let data = null;
let category = 'all';
let busy = false;
let visibleCount = 40;
let loadingStore = null;
let loadingMode = 'lookup';
let selectedStoreId = '0165';
let priceMin = 0;
let priceMax = null; // null follows the full price range of the selected store.
let priceCeiling = 1000;
let editingPriceInput = null;
try { const saved = localStorage.getItem('vinkollen.store'); if (/^\d{4}$/.test(saved ?? '')) selectedStoreId = saved; } catch { /* Storage can be disabled. */ }
function acceptSnapshot(snapshot) {
  data = snapshot;
  const grapeSelect = $('#grape');
  const selectedGrape = grapeSelect.value;
  const grapes = grapeOptions(snapshot.wines);
  grapeSelect.replaceChildren(new Option(grapes.length ? 'Alla druvor' : 'Druvuppgifter saknas', ''),
    ...grapes.map(([key, name]) => new Option(name, key)));
  grapeSelect.disabled = grapes.length === 0;
  grapeSelect.value = grapes.some(([key]) => key === selectedGrape) ? selectedGrape : '';
  priceCeiling = Math.max(100, Math.ceil(Math.max(0, ...snapshot.wines.map(w => w.price)) / 100) * 100);
  priceMin = Math.min(priceMin, priceCeiling);
  if (priceMax !== null) priceMax = Math.max(priceMin, Math.min(priceMax, priceCeiling));
  selectedStoreId = snapshot.store.id;
  try { localStorage.setItem('vinkollen.store', selectedStoreId); } catch { /* List remains usable. */ }
}
const formatNumber = value => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(value);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const placementCache = new Map(), placementRequests = new Map();
let placementQueue = [], placementActive = 0;
const placementObserver = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) {
    placementObserver.unobserve(entry.target);
    placementQueue.push(entry.target);
  }
  drainPlacements();
}, {rootMargin:'100px'});

function showPlacement(node, value) {
  if (!node.isConnected) return;
  if (!value.section || !value.shelf) { node.textContent = 'Placering saknas hos Systembolaget'; return; }
  node.title = `Placering i ${data.store.label}. Hämtad ${new Date(value.fetchedAt).toLocaleString('sv-SE')}. Uppgiften sparas i upp till sex timmar.`;
  node.innerHTML = `<span class="placement-part">Sektion <span class="section-sign"><svg viewBox="0 0 46 44" aria-hidden="true"><path d="M2 9C10 9 12 2 23 2s13 7 21 7v26c-8 0-10 7-21 7S10 35 2 35Z"/></svg><strong>${escape(value.section)}</strong></span></span><span class="placement-part">Hylla <strong class="shelf-sign">${escape(value.shelf)}</strong></span>`;
}

async function drainPlacements() {
  while (placementActive < 2 && placementQueue.length) {
    const node = placementQueue.shift();
    if (!node.isConnected) continue;
    const {storeId, productId} = node.dataset;
    const key = `${storeId}:${productId}`;
    placementActive++;
    (async () => {
      try {
        let cached = placementCache.get(key);
        if (!cached || cached.expiresAt <= Date.now()) {
          if (!placementRequests.has(key)) {
            placementRequests.set(key, fetch(`/api/placement?storeId=${storeId}&productId=${encodeURIComponent(productId)}`).then(async response => {
              if (!response.ok) throw new Error('Placeringen kunde inte hämtas.');
              const value = await response.json();
              if (value.storeId !== storeId || value.productId !== productId) throw new Error('Fel butiksplacering.');
              const result = {value, expiresAt:Date.parse(value.fetchedAt) + 6 * 60 * 60 * 1000};
              placementCache.set(key, result);
              return result;
            }).finally(() => placementRequests.delete(key)));
          }
          cached = await placementRequests.get(key);
        }
        showPlacement(node, cached.value);
      } catch {
        if (node.isConnected) node.textContent = 'Se placering hos Systembolaget';
      } finally { placementActive--; drainPlacements(); }
    })();
  }
}

function syncPriceControls() {
  const maximum = priceMax ?? priceCeiling;
  for (const [id, value] of [['price-min', priceMin], ['price-max', maximum]]) {
    const input = $('#' + id);
    input.max = priceCeiling;
    if (editingPriceInput !== id) input.value = value;
    input.setAttribute('aria-valuetext', `${formatNumber(value)} kronor`);
  }
  for (const [bound, value] of [['min', priceMin], ['max', maximum]]) {
    const input = $(`#price-${bound}-slider`);
    input.value = priceToPosition(value, priceCeiling) * 10000;
    input.setAttribute('aria-valuenow', value);
    input.setAttribute('aria-valuetext', `${formatNumber(value)} kronor`);
    input.setAttribute('aria-description', priceCeiling > 1000 ? 'Första halvan av reglaget är 0 till 500 kronor. Piltangenter ändrar priset en krona.' : 'Piltangenter ändrar priset en krona.');
  }
  $('#price-summary').hidden = priceMin === 0 && priceMax === null;
  $('#price-summary').textContent = `${formatNumber(priceMin)}–${formatNumber(maximum)} kr`;
  $('#price-min-slider').setAttribute('aria-valuemax', maximum);
  $('#price-min-slider').setAttribute('aria-valuemin', 0);
  $('#price-max-slider').setAttribute('aria-valuemin', priceMin);
  $('#price-max-slider').setAttribute('aria-valuemax', priceCeiling);
  $('#price-scale-mid').textContent = formatNumber(priceMidpoint(priceCeiling));
  $('#price-scale-max').textContent = `${formatNumber(priceCeiling)} kr`;
  $('.price-sliders').style.setProperty('--range-start', `${priceToPosition(priceMin, priceCeiling) * 100}%`);
  $('.price-sliders').style.setProperty('--range-end', `${priceToPosition(maximum, priceCeiling) * 100}%`);
}

function changePrice(bound, value) {
  if (!Number.isFinite(value)) { syncPriceControls(); return; }
  value = Math.max(0, Math.min(priceCeiling, Math.round(value)));
  if (bound === 'min') priceMin = Math.min(value, priceMax ?? priceCeiling);
  else { const maximum = Math.max(value, priceMin); priceMax = maximum === priceCeiling ? null : maximum; }
  visibleCount = 40;
  render();
}

function card(wine) {
  const rating = wine.rating;
  const vintageLabel = !rating?.vintage ? 'Provad årgång ej angiven' : `${rating.sameVintage ? '✓ Bedömd årgång' : '↳ Betyg för annan årgång'} ${rating.vintage}`;
  const value = visibleValueRating(rating);
  const grapes = visibleGrapes(wine);
  const valueBadge = value ? `<div class="value-badge value-${value.code}"><strong>${escape(value.label)}</strong><small>Vid provningen</small></div>` : '';
  const reviewedPrice = value && rating.reviewedPrice ? `<p class="review-price">Pris vid provningen · ${formatNumber(rating.reviewedPrice)} kr</p>` : '';
  const vintageReview = `<p class="review ${rating?.sameVintage ? '' : 'other'}">${escape(vintageLabel)}</p>`;
  const image = wine.image?.startsWith('https://product-cdn.systembolaget.se/')
    ? `<img src="${escape(wine.image)}_200.png" alt="" loading="lazy" width="160" height="156">`
    : '<span class="bottle-fallback" aria-hidden="true">d.</span>';
  const title = `<h3>${escape(wine.name)}</h3>`;
  const origin = [wine.country, wine.region].filter(Boolean).join(' · ');
  const score = rating ? `<div class="rating" role="img" aria-label="${formatNumber(rating.points)} av 20 poäng"><strong>${formatNumber(rating.points)}</strong><small>AV 20</small></div>` : '';
  const front = `<div class="card-face card-front">
    <div class="bottle-area">${image}${score}${valueBadge}</div>
    <div class="card-content">
      <div class="card-identity">
        ${origin ? `<p class="origin">${escape(origin)}</p>` : ''}
        ${title}
        <p class="subtitle">${escape(wine.subtitle || wine.producer)}</p>
      </div>
      <p class="details"><span>${escape(wine.vintage || 'Årgång ej angiven')}</span><span>${formatNumber(wine.volume / 10)} cl</span><span>Nr ${escape(wine.shortNumber)}</span>${wine.organic ? '<span class="wine-organic">Ekologiskt</span>' : ''}</p>
      ${grapes.length ? `<p class="card-grapes"><span>Druvor</span> ${escape(grapes.join(', '))}${grapes === wine.grapes ? '' : ' <small>Vinlocus</small>'}</p>` : ''}
      <div class="card-review-summary">${rating ? `${vintageReview}<button class="flip-card" type="button">Läs recension</button>` : '<p class="review none">Ingen säker bedömning</p>'}</div>
      <div class="store-placement" data-store-id="${escape(data.store.id)}" data-product-id="${escape(wine.id)}">Hämtar butiksplacering…</div>
      <div class="card-bottom"><span class="price">${formatNumber(wine.price)}<small>kr</small></span><a class="product-link" href="${escape(wine.url)}" target="_blank" rel="noopener noreferrer">Till Systembolaget <span>↗</span></a></div>
    </div>
  </div>`;
  const back = rating ? `<div class="card-face card-back" inert aria-hidden="true">
    <div class="review-heading"><p class="origin">VINLOCUS · RECENSION</p><button type="button" class="unflip-card">Vänd tillbaka</button></div>
    <div class="review-body" role="region" aria-label="Recension" tabindex="0">
      ${title}${vintageReview}${reviewedPrice}
      <p class="review-text" aria-live="polite">Laddar recensionen…</p>
    </div>
    <a class="review-source" href="${escape(rating.url)}" target="_blank" rel="noopener noreferrer">Läs hos Vinlocus</a>
  </div>` : '';
  return `<article class="card ${rating ? 'can-flip' : ''}" data-product-id="${escape(wine.id)}"><div class="card-inner">${front}${back}</div></article>`;
}

function render() {
  placementObserver.disconnect();
  placementQueue = [];
  const changeStore = $('#change-store');
  if (!data && !loadingStore) {
    changeStore.textContent = 'Välj butik';
    changeStore.disabled = false;
    $('#store-title').textContent = 'Systembolaget';
    $('#store-address').textContent = '';
    $('#refresh').disabled = true;
    $('#loaded').textContent = 'Ingen vinlista hämtad';
    for (const selector of listControls) $(selector).hidden = true;
    $('#grid').innerHTML = '<div class="empty"><strong>Ingen vinlista att visa ännu.</strong>Välj en butik för att försöka igen.</div>';
    $('#grid').setAttribute('aria-busy', 'false');
    return;
  }
  const displayedStore = busy && loadingStore ? loadingStore : data.store;
  $('#store-title').textContent = displayedStore.label;
  $('#store-address').textContent = [displayedStore.city, `Butik ${displayedStore.id}`].filter(Boolean).join(' · ');
  changeStore.textContent = 'Byt butik';
  changeStore.disabled = busy;
  $('#refresh').disabled = busy;
  for (const selector of listControls) $(selector).hidden = busy;
  if (busy) {
    $('#loaded').textContent = loadingMode === 'refresh' ? 'Uppdaterar butikens sortiment…' : 'Hämtar butikens sortiment…';
    const explanation = loadingMode === 'first'
      ? 'Det här är första hämtningen för den här butiken. Vi hämtar hela vinsortimentet och kopplar på Vinlocus-bedömningarna. Nästa gång öppnas den sparade listan direkt.'
      : loadingMode === 'refresh' ? 'Vi hämtar ett nytt butiksunderlag och matchar det mot Vinlocus. Den sparade listan ersätts när allt är klart.'
      : 'Vi kontrollerar om butikens vinlista redan finns sparad.';
    $('#grid').innerHTML = `<div class="store-loading"><span class="loading-spinner" aria-hidden="true"></span><h3>${loadingMode === 'lookup' ? 'Öppnar' : 'Hämtar viner för'} ${escape(displayedStore.label)}</h3><p>${explanation}</p><progress id="load-progress" aria-label="Hämtning av butikens viner"></progress><p id="load-count">${loadingMode === 'first' ? 'Det kan ta en stund första gången.' : 'Förbereder vinlistan…'}</p></div>`;
    $('#grid').setAttribute('aria-busy', 'true');
    return;
  }
  const query = $('#search').value.trim();
  const grape = $('#grape').value;
  syncPriceControls();
  const wines = selectWines(data.wines, { query, category, priceMin, priceMax: priceMax ?? Infinity,
    rated: $('#rated').checked, sameVintage: $('#vintage').checked,
    organic: $('#organic').checked, value: $('#value').value, size: $('#size').value, grape, sort: $('#sort').value });
  const rated = wines.filter(w => w.rating).length;
  const moreFilters = [grape, $('#value').value !== 'all', $('#size').value !== 'all', $('#rated').checked, $('#organic').checked].filter(Boolean).length;
  $('#active-filters').hidden = moreFilters === 0;
  $('#active-filters').textContent = `${moreFilters} ${moreFilters === 1 ? 'aktivt' : 'aktiva'}`;
  $('#count').textContent = `${wines.length} ${wines.length === 1 ? 'vin' : 'viner'} · ${rated} med bedömning`;
  $('#show-results').textContent = wines.length ? `Visa ${formatNumber(wines.length)} ${wines.length === 1 ? 'vin' : 'viner'}` : 'Visa resultat';
  $('#loaded').textContent = data.storeComplete
    ? `Hela butiken · ${formatNumber(data.total)} vinprodukter`
    : `${data.wines.length} av ${formatNumber(data.total)} butiksprodukter hämtade`;
  $('#notice p').textContent = data.storeComplete && data.ratingsComplete
    ? 'Vinlocus-betyget gäller den provade årgången. Kontrollera aktuellt hyllsaldo hos Systembolaget.'
    : 'Ett begränsat butiksurval visas tills hela butiken och betygsregistret är färdighämtade. Betygen gäller den provade årgången. Butikssortiment är inte en garanti för aktuellt hyllsaldo.';
  $('#grid').innerHTML = wines.length ? wines.slice(0, visibleCount).map(card).join('') : '<div class="empty"><strong>Inga viner i just det här urvalet.</strong>Prova ett annat filter.</div>';
  document.querySelectorAll('.store-placement').forEach(node => placementObserver.observe(node));
  $('#grid').setAttribute('aria-busy', String(busy));
  $('#reset').hidden = category === 'all' && !query && !moreFilters && !$('#vintage').checked && priceMin === 0 && priceMax === null;
  $('#refresh').disabled = busy;
  $('#more').hidden = wines.length <= visibleCount;
  $('#more').textContent = `Visa fler viner (${Math.min(visibleCount, wines.length)} av ${wines.length}) ↓`;
  const time = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' }).format(new Date(data.fetchedAt));
  $('#updated').textContent = `Butiksunderlag hämtat ${time}. ${data.storeComplete ? 'Sortering och filter omfattar hela det hämtade butikssortimentet.' : 'Topplistan gäller endast de hämtade vinerna.'}${data.ratings?.updatedAt ? ` Betygsregister uppdaterat ${new Intl.DateTimeFormat('sv-SE', {day:'numeric',month:'short',timeZone:'Europe/Stockholm'}).format(new Date(data.ratings.updatedAt))}.` : ''}`;
  document.querySelectorAll('.bottle-area img').forEach(img => img.addEventListener('error', () => {
    const replacement = document.createElement('span');
    replacement.className = 'bottle-fallback'; replacement.textContent = 'd.'; replacement.setAttribute('aria-hidden', 'true');
    img.replaceWith(replacement);
  }, { once: true }));
}

document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => {
  category = button.dataset.category;
  visibleCount = 40;
  document.querySelectorAll('.tab').forEach(tab => {
    const active = tab === button;
    tab.classList.toggle('active', active); tab.setAttribute('aria-pressed', String(active));
  });
  render();
}));
const resetPage = () => { visibleCount = 40; render(); };
$('#search').addEventListener('input', resetPage);
['grape', 'value', 'size', 'rated', 'vintage', 'organic', 'sort'].forEach(id => $('#' + id).addEventListener('change', resetPage));
for (const bound of ['min', 'max']) {
  $(`#price-${bound}-slider`).addEventListener('input', event => changePrice(bound, positionToPrice(event.target.valueAsNumber / 10000, priceCeiling)));
  $(`#price-${bound}-slider`).addEventListener('keydown', event => {
    const current = bound === 'min' ? priceMin : priceMax ?? priceCeiling;
    const values = {ArrowLeft:current-1, ArrowDown:current-1, ArrowRight:current+1, ArrowUp:current+1, PageDown:current-25, PageUp:current+25, Home:0, End:priceCeiling};
    if (!(event.key in values)) return;
    event.preventDefault();
    changePrice(bound, values[event.key]);
  });
  $(`#price-${bound}`).addEventListener('input', event => {
    if (!Number.isFinite(event.target.valueAsNumber)) return;
    editingPriceInput = event.target.id;
    try { changePrice(bound, event.target.valueAsNumber); } finally { editingPriceInput = null; }
  });
  $(`#price-${bound}`).addEventListener('change', event => changePrice(bound, event.target.valueAsNumber));
}
$('.price-sliders').addEventListener('click', event => {
  if (event.target !== event.currentTarget) return; // Native thumbs handle dragging.
  const rect = event.currentTarget.getBoundingClientRect();
  const thumbSize = parseFloat(getComputedStyle(event.currentTarget).getPropertyValue('--price-thumb-size'));
  const position = Math.max(0, Math.min(1, (event.clientX - rect.left - thumbSize / 2) / Math.max(1, rect.width - thumbSize)));
  const bound = Math.abs(position - priceToPosition(priceMin, priceCeiling)) < Math.abs(position - priceToPosition(priceMax ?? priceCeiling, priceCeiling)) ? 'min' : 'max';
  changePrice(bound, positionToPrice(position, priceCeiling));
  $(`#price-${bound}-slider`).focus();
});
$('#reset').addEventListener('click', () => {
  $('#grape').value = '';
  $('#search').value = ''; priceMin = 0; priceMax = null; $('#value').value = 'all'; $('#size').value = 'all';
  ['rated','vintage','organic'].forEach(id => $('#' + id).checked = false);
  document.querySelector('[data-category="all"]').click();
  $('#results').focus({ preventScroll: true });
});
$('#show-results').addEventListener('click', () => {
  showFilterOptions(null);
  $('#results').focus({ preventScroll: true });
  $('#results').scrollIntoView({ block: 'start' });
});
for (const id of ['search', 'store-search']) $('#' + id).addEventListener('keydown', event => {
  if (mobileLayout.matches && event.key === 'Enter' && !event.isComposing) event.currentTarget.blur();
});

async function load(target = data?.store ?? {id: selectedStoreId, label: `Butik ${selectedStoreId}`}) {
  if (busy) return;
  if (data && !data.canRefresh) {
    $('#status').textContent = 'Lokal förhandsvisning: lägg till API-nyckeln i .env och starta om servern för att hämta färska eller fler viner.';
    return;
  }
  busy = true;
  loadingStore = target;
  loadingMode = target.id !== data?.store.id ? 'first' : 'refresh';
  const button = $('#refresh');
  const original = button.innerHTML;
  button.textContent = 'Hämtar viner och betyg…';
  $('#status').textContent = 'Hämtar hela butikens sortiment och matchar mot det lokala betygsregistret…';
  render();
  const timer = setInterval(() => { pollStatus().catch(() => {}); }, 1500);
  try {
    let response = await fetch(`/api/load?storeId=${encodeURIComponent(target.id)}`, { method: 'POST' });
    let next = await response.json();
    // Cloud progress comes back with each checkpoint. The local server still
    // uses the status endpoint while building its single response.
    if (response.status === 202) clearInterval(timer);
    while (response.status === 202 && next.pending) {
      if (next.refresh) showLoadProgress(next.refresh);
      if (next.retryAfterMs > 0) await new Promise(resolve => setTimeout(resolve, next.retryAfterMs));
      response = await fetch(`/api/load?storeId=${encodeURIComponent(target.id)}&advance=1`, {method:'POST'});
      next = await response.json();
    }
    if (!response.ok) throw new Error(next.error ?? 'Hämtningen misslyckades.');
    if (next.store?.id !== target.id) throw new Error('Svaret tillhör en annan butik.');
    acceptSnapshot(next);
    visibleCount = 40;
    $('#status').textContent = 'Hela butikens sortiment är uppdaterat och betygsmatchat.';
  } catch (error) { $('#status').textContent = `${error.message} ${data ? 'Det tidigare urvalet visas igen.' : 'Välj en butik för att försöka igen.'}`; }
  finally { clearInterval(timer); busy = false; loadingStore = null; button.innerHTML = original; render(); }
}
$('#refresh').addEventListener('click', () => load());
$('#more').addEventListener('click', () => { visibleCount += 40; render(); });

function showLoadProgress(refresh) {
  const progress = $('#load-progress');
  const counter = $('#load-count');
  const { phase, loaded = 0, total, direction, error } = refresh;
  const counts = `${formatNumber(loaded)} av ${total == null ? '…' : formatNumber(total)} viner hämtade`;
  let detail = '';
  if (error) detail = 'Ett steg behöver hämtas igen.';
  else if (phase === 'matching') detail = 'Vinerna är hämtade. Kopplar på bedömningarna…';
  else if (phase === 'verify') detail = 'Kontrollerar att sortimentet är komplett…';
  else if (direction === 'Descending') detail = 'Hämtar in de viner som saknas…';
  if (counter) counter.textContent = detail ? `${counts}. ${detail}` : counts;
  if (progress && total != null) { progress.max = Math.max(1, total); progress.value = loaded; }
  $('#status').textContent = detail || `Hämtar ${loadingStore?.label ?? 'butikens sortiment'}: ${counts}.`;
}

async function pollStatus() {
  const response = await fetch(`/api/status?storeId=${loadingStore?.id ?? selectedStoreId}`);
  if (!response.ok) return;
  const status = await response.json();
  if (busy && status.refresh.running) {
    showLoadProgress(status.refresh);
  } else if (!busy && !data?.storeComplete && status.registry?.status === 'running') {
    $('#status').textContent = `Betygsregistret fylls: ${formatNumber(status.registry.processedRecords ?? status.registry.savedReviews)} av ${formatNumber(status.registry.expectedTotal ?? 0)} källposter. Det tidigare urvalet visas under tiden.`;
  }
  if (!busy && !data?.storeComplete && status.registry?.status === 'complete') {
    const res = await fetch(`/api/wines?storeId=${selectedStoreId}`);
    if (res.ok) { acceptSnapshot(await res.json()); render(); }
    $('#status').textContent = data?.storeComplete ? 'Hela butikens sortiment är betygsmatchat.' : 'Betygsregistret är färdigt. Butikens fullständiga matchning förbereds.';
  }
  return status;
}

try {
  let response = await fetch(`/api/wines?storeId=${selectedStoreId}`);
  if (!response.ok && selectedStoreId !== '0165') {
    selectedStoreId = '0165';
    response = await fetch('/api/wines?storeId=0165');
  }
  const snapshot = await response.json();
  if (!response.ok) throw new Error(snapshot.error ?? 'Kunde inte läsa vinlistan.');
  acceptSnapshot(snapshot);
  render();
  const watchImport = async () => {
    try {
      const status = await pollStatus();
      if (!data?.storeComplete && ['running','complete'].includes(status?.registry?.status)) setTimeout(watchImport, 3000);
    } catch { /* List remains usable if status polling fails. */ }
  };
  watchImport();
} catch (error) {
  data = null;
  for (const selector of listControls) $(selector).hidden = true;
  $('#grid').innerHTML = '<div class="empty"><strong>Vinlistan kunde inte laddas.</strong>Kontrollera servern och försök igen.</div>';
  $('#status').textContent = error.message;
  $('#loaded').textContent = 'Data saknas';
  $('#grid').setAttribute('aria-busy', 'false');
  $('#refresh').disabled = true;
}

let searchVersion = 0;
let searchTimer;
let searchRequest;
async function findStores() {
  const version = ++searchVersion;
  searchRequest?.abort(); searchRequest = new AbortController();
  $('#store-search-status').textContent = 'Söker butiker…';
  $('#store-results').setAttribute('aria-busy', 'true');
  $('#store-results').querySelectorAll('button').forEach(button => { button.disabled = true; });
  try {
    const response = await fetch(`/api/stores?q=${encodeURIComponent($('#store-search').value)}`, { signal: searchRequest.signal });
    const result = await response.json();
    if (version !== searchVersion) return;
    if (!response.ok) throw new Error(result.error);
    $('#store-search-status').textContent = result.stores.length ? `${result.stores.length} ${result.stores.length === 1 ? 'träff' : 'träffar'}${result.stores.length === 30 ? ' · precisera sökningen för fler butiker' : ''}` : 'Inga butiker hittades. Prova en annan ort eller adress.';
    const results = document.createDocumentFragment();
    result.stores.forEach(store => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.className = 'store-result';
      const name = document.createElement('strong'); name.textContent = store.label;
      const address = document.createElement('span'); address.textContent = `${store.city} · ${store.address} · ${store.id}`;
      if (data?.store.id === store.id) name.textContent += ' · Vald butik';
      button.append(name, address); button.addEventListener('click', () => chooseStore(store));
      item.append(button); results.append(item);
    });
    $('#store-results').replaceChildren(results);
    $('#store-results').scrollTop = 0;
  } catch (error) { if (version === searchVersion && error.name !== 'AbortError') $('#store-search-status').textContent = error.message; }
  finally { if (version === searchVersion) { $('#store-results').setAttribute('aria-busy', 'false'); $('#store-results').querySelectorAll('button').forEach(button => { button.disabled = false; }); } }
}
async function chooseStore(store) {
  if (busy) return;
  $('#store-dialog').close();
  $('#status').textContent = `Läser ${store.label}…`;
  busy = true; loadingStore = store; loadingMode = 'lookup'; render();
  $('#wines').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
  try {
    const response = await fetch(`/api/wines?storeId=${store.id}`);
    if (response.status === 404) {
      busy = false;
      await load(store);
      return;
    }
    const snapshot = await response.json();
    if (!response.ok) throw new Error(snapshot.error);
    if (snapshot.store?.id !== store.id) throw new Error('Svaret tillhör en annan butik.');
    acceptSnapshot(snapshot); visibleCount = 40;
    $('#status').textContent = `${store.label} är vald. Visar det senast hämtade butiksunderlaget.`;
  } catch (error) { $('#status').textContent = `${error.message} Den tidigare butiken visas fortfarande.`; }
  finally { busy = false; loadingStore = null; render(); }
}
const storeDialog = $('#store-dialog');
const viewport = window.visualViewport;
function sizeStoreDialog() {
  if (!storeDialog.open || !viewport) return;
  storeDialog.style.setProperty('--viewport-top', `${viewport.offsetTop}px`);
  storeDialog.style.setProperty('--viewport-height', `${viewport.height}px`);
}
viewport?.addEventListener('resize', sizeStoreDialog);
viewport?.addEventListener('scroll', sizeStoreDialog);
$('#change-store').addEventListener('click', () => {
  $('#store-search').value = '';
  storeDialog.showModal(); sizeStoreDialog(); findStores();
});
$('#close-stores').addEventListener('click', () => storeDialog.close());
$('#store-search').addEventListener('input', () => {
  ++searchVersion; searchRequest?.abort(); clearTimeout(searchTimer); searchTimer = setTimeout(findStores, 200);
});

const reviewRequests = new Map();
function turnCard(card, open) {
  const front = card.querySelector('.card-front');
  const back = card.querySelector('.card-back');
  if (!back || card.classList.contains('is-turning')) return;
  card.classList.toggle('is-flipped', open);
  const showFace = () => {
    if (!card.isConnected) return;
    card.classList.toggle('shows-back', open);
    front.inert = open; back.inert = !open;
    front.setAttribute('aria-hidden', String(open)); back.setAttribute('aria-hidden', String(!open));
    card.querySelector(open ? '.unflip-card' : '.flip-card').focus({preventScroll:true});
    const rect = card.getBoundingClientRect();
    if ((open && (rect.top < 16 || rect.bottom > innerHeight)) || (!open && rect.bottom < 44)) {
      card.scrollIntoView({ block: 'start', behavior: mobileLayout.matches || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) showFace();
  else {
    card.classList.add('is-turning');
    setTimeout(showFace, 200);
    setTimeout(() => card.classList.remove('is-turning'), 400);
  }
}
$('#grid').addEventListener('click', async event => {
  const card = event.target.closest('.can-flip');
  if (!card || event.target.closest('a')) return;
  if (card.classList.contains('is-flipped')) { turnCard(card, false); return; }
  turnCard(card, true);
  const text = card.querySelector('.review-text');
  const key = `${data.store.id}:${card.dataset.productId}`;
  if (!reviewRequests.has(key)) {
    const request = fetch(`/api/review?storeId=${data.store.id}&productId=${encodeURIComponent(card.dataset.productId)}`).then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error ?? 'Recensionen kunde inte hämtas. Läs den hos Vinlocus.');
      return value;
    });
    reviewRequests.set(key, request);
    request.catch(() => reviewRequests.delete(key));
  }
  try { const review = await reviewRequests.get(key); text.textContent = review.text.replace(/<br\s*\/?\s*>/gi, '\n'); }
  catch (error) { text.textContent = error.message; }
});
$('#grid').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    const card = event.target.closest('.is-flipped');
    if (card) { event.preventDefault(); turnCard(card, false); }
  }
});
