# API probe, 2026-11-09

Small read-only requests made with Python's standard library. Raw responses are in
`probe-results/`. Original supplied files were left unchanged.

## Confirmed

- Systembolaget product search works with just the supplied subscription-key
  header; no browser cookies, Origin or Referer were needed in this test.
- `categoryLevel1=Vin&storeId=0165&isInStoreAssortmentSearch=true&page=1&size=30`
  returned 30 products, `docCount=1242`, `totalPages=42`, `nextPage=2`.
  Only page 1 was fetched. This does not independently establish physical stock.
- Vinlocus POST works without cookies using form-encoded data and
  `X-Requested-With: XMLHttpRequest`.
- Vinlocus `query=57289` returned one review whose external article reference is
  exactly 57289: Robert Weil Junior Spätburgunder Unique, vintage 2021, 13 points.
- Empty-query Vinlocus search returned `total=27630`, with 10 reviews on page 0.
  Only that page was fetched; a complete import and pagination stability were not tested.
- Queries 20320 and 2627 returned no reviews. Query 2138 returned one review.

## Matching cautions

- Systembolaget provides `productId`, `productNumber`, `productNumberShort`,
  `vintage` and `volume` (ml).
- Supplied Vinlocus references include both short numbers (57289) and full
  numbers (9272901), nonnumeric references and empty references.
- For article 2138, current Systembolaget data names d'Arenberg (2025), while
  Vinlocus returns Urlar Pinot Noir (2018). Number equality alone is insufficient;
  the cause of the discrepancy has not been determined.
- A short article number may cover multiple package variants. The supplied SB
  page contains multiple products with short number 5354, for example.
- Vinlocus volume is represented as `75` in the sampled review; verify units
  before comparing it with Systembolaget's ml values.
- No exact store-specific stock count was identified in the sampled product.
- The two original saved pages have no matching numeric references against
  either SB number field. They also use different wine filters.

## Proposed next implementation

Import and index permitted Vinlocus data separately, then intersect it with the
selected store's paginated products. Keep full and short article references
distinct, validate identity and packaging, and label vintage differences.
Reject conflicting identities rather than displaying their ratings.
Sort the complete matched selection before applying display pagination.

`probe_apis.py` is a reproducible minimal probe. Supply
`SYSTEMBOLAGET_API_KEY` through the environment; the key is not stored in the script.

## Pagination follow-up, 2026-11-09

- The site's `wine-tasting-search.js` increments `bottlesIndex` by `quantity`.
  Despite its name, `pageIndex` is an item offset. With `pageSize=50`, passing
  0, 1, 2 returned the same first 50 results. Passing 0, 50, 100 returned three
  distinct batches with no overlap in the retained review fields.
- `Name asc` is an option in the site's own sort selector. It was used for this
  probe and the importer; no unique secondary sort is exposed in the inspected UI.
- All probe responses reported 27,630 results. The first page's fingerprint was
  unchanged on a repeat request. The first three pages had 129 numeric references
  among 150 reviews; missing references must not be interpreted as missing ratings.
- `data/vinlocus-probe.json` contains the latest probe's metrics. Fingerprints use
  retained identity/rating fields, not review text or images.
- The same offset correction was applied to the prototype's article-search
  pagination in `lib/sources.mjs`.
- The resumable SQLite importer is separate from the existing website's data
  path. A partial import is not a complete ratings registry or a whole-store ranking.
- These tests establish observed pagination behavior for a small sample. They do
  not verify all 27,630 records, a frozen snapshot, or permission to republish data.

## Whole-store integration, 2026-11-10

- Store 0165 now reports 1,240 wine products over 42 pages (the earlier probe
  reported 1,242). Store assortment changes over time.
- The default product ordering produced overlapping pages. Explicit
  `sortBy=Name&sortDirection=Ascending` improved ordering but still returned
  1,237 unique products across all 42 pages: equal names at page boundaries can
  yield duplicate products and gaps.
- A descending-name pass recovered the remaining three products. The stored
  catalog has exactly 1,240 distinct product IDs and a stable first-page identity
  on the final verification request. Both passes' counts must agree with the
  initial total; incomplete coverage never replaces a previously served snapshot.
- Vinlocus source page at offset 14,250 exposes Lake Chalice The Raptor
  Chardonnay 2017 twice with the same review URL, score, volume and article number.
  The raw records differ only in `wineBottleImage`. The importer now counts both
  source records but stores the retained rating once. Repeated/overlapping pages
  still stop the import.
- `/api/load` now fetches the entire store and uses the latest completed SQLite
  generation. It no longer makes one Vinlocus query per store product.
- Browser filters and sorting run on the entire snapshot before slicing it into
  40-card display batches. `/api/status` exposes registry/refresh progress.
- API responses are not frozen snapshots. Count and boundary checks detect
  common pagination failures but cannot establish transactional consistency for
  data that changes while it is fetched. Store assortment is not independently
  verified physical stock.

### Verified complete import and match

- Completed all 553 Vinlocus pages: 27,630 processed source entries, 27,628
  distinct retained reviews, two duplicate entries, 25,431 reviews with numeric
  references and 14,744 distinct numeric references. Final first/last-page
  fingerprint checks passed; generation status is `complete`.
- Matching the 1,240-product catalog against that completed generation produced
  672 rated products, including 249 with the same reported vintage. These are
  product counts, not counts of distinct wine names or reviews.
- Browser checks confirmed 40 then 80 display cards without changing the full
  result set; rated-only shows 672, same-vintage shows 249, and adding a maximum
  price of SEK 150 shows 140. Price sorting is applied before display slicing.
- Source year `0` is normalized to an unspecified vintage and never treated as
  proof of an exact vintage match.


## Store selection, 2026-11-29

- The public site-search endpoint `/sb-api-ecommerce/v1/sitesearch/site` returned
  900 sites. Filtering agents, blocked sites and invalid IDs yielded 453 selectable
  stores. The compact directory is cached locally for a day.
- Store 0165 is Folkungagatan 56, Stockholm. The original snapshot remains a
  legacy fallback only for that store; all new snapshots use separate files
  under `data/snapshots/<storeId>.json`.
- Fältöversten (0102): all 1,365 wine products fetched and matched, with 711
  ratings and 269 same-vintage ratings using the existing complete registry.
- A first-time browser selection of Storgatan 15 B, Arjeplog (2515) fetched all
  326 products and matched 117 ratings. Reload retained the choice and cached list.
- Browser checks verified address search (Karlaplan), cached store switching,
  first-time store loading and persistence after reload. The initial implementation
  retained the prior store while fetching; the loading-state update below replaces this.
- Store IDs remain four-digit strings; requests and cache paths reject malformed
  IDs. An explicit store-ID check prevents a saved catalog for another store from
  being used during matching.

## Loading states and value ratings, 2026-11-29

- Changing stores immediately hides the previous cards and shows the selected
  store with a loading indicator. First-fetch copy explains that the full list is
  fetched once and saved. Polling updates progress without recreating the panel.
- A real first-time selection of Arvika (1706) verified zero previous-store cards
  during loading, then a complete 749-product list. Cached selections reuse saved
  lists; refreshing explicitly fetches a new catalog.
- Store search retains its results until the next response is ready. The dialog
  has a fixed viewport-constrained height and scrollable results. Browser checks
  with matches and no matches preserved its height, position and input focus.
- The official Vinlocus frontend's `wine-tasting-search.js` maps
  `wineBottleRateCategorySymbol` as 0 = Ej prisvärt, 1 = Prisvärt,
  2 = Mer än prisvärt, 3 = Fynd. Missing values produce no badge.
- Projection version 2 retains this symbol and `wineBottlePrice`. The displayed
  value badge and historical tasting price use the same selected review as the
  quality score and vintage. They do not calculate value from today's price.
- The refreshed complete generation contains 27,795 distinct reviews from 27,797
  source entries across 278 pages; boundary checks passed. All five cached stores
  were rematched. Store 0165 now has 675 rated products, all with value symbols.
- Source prices such as `2,649` use comma-grouped thousands and are parsed as
  SEK 2,649. Browser checks confirmed all four labels and the corrected price.

## Cloudflare deployment, 2026-12-01

- Worker `vinkollen` serves the unchanged frontend and a D1-backed API at
  `https://vin.goodbearconsulting.se`. The custom-domain changeset had no DNS
  conflicts; the apex domain was not changed.
- D1 was seeded with 25,598 numerically referenced reviews from complete
  generation 2 and six complete cached stores (5,502 products). The full registry
  summary retains 27,795 reviews; nonnumeric references cannot match products.
- Import wrote 87,814 rows including indexes. This is a substantial portion of
  the free daily write allowance, so importing is separate from code deployment.
- Fresh loading was verified from the published browser: Bjurholm (2418), 314
  products, 108 rated. The complete result was then read via the custom domain.
- Job pages persist in D1 with a lease, page checkpoint, idempotent product
  inserts, reverse-sort reconciliation and first-page/count checks. A snapshot
  pointer is replaced only after verification. Three consecutive failures on a
  page leave the previous list in place.
- The browser advances an active job with same-origin POSTs. A minute cron can
  resume one page when the browser closes. Persistent limits cap new jobs at
  20/day globally and one/store/hour; cached reads do not start a job.
- Source-register refresh and deployment are separate manual operations for now.
  GitHub CI tests and checks the bundle; it does not automatically deploy.

## Ambiguous zero values and readability, 2026-12-01

- Exact current search responses returned `wineBottleRateCategorySymbol: 0` for
  Beaucastel Rouge 2016, Salus Cabernet Sauvignon 2019 and Krug Edition 174.
  The first two detail pages contain a product-specific
  `c-wine-bottle__left-rate` block with `ws_0.svg` and “Ej prisvärt”; Krug does not.
  A shared symbol legend appears on all pages and cannot establish a classification.
- The frontend now suppresses zero assessments, including previously cached
  snapshots. Quality scores remain visible. No extra detail-page fetches or
  register reimport are performed; raw source values are retained.
- Exact value filters 1/2/3 are applied to the full store before display slicing.
  Browser verification on store 0165 found 125 Fynd, or 113 with price <= SEK 150;
  resetting filters restored 1,240 products. No negative badge was rendered.
- Body and input text use 16px at the default root size, supporting metadata uses
  14–15px, and the muted color has greater contrast. Cards use three desktop
  columns, two on tablet and one on narrow mobile. Layout checks at 320, 390,
  768 and 1,440px showed no page-wide horizontal overflow.
- The owner has connected Cloudflare Workers Builds to the GitHub repository;
  main-branch pushes now deploy automatically, separately from GitHub Actions CI.

## Price interval, favicon and review cards, 2026-12-01

- Typography was reduced to a middle step: ordinary copy about 14px, supporting
  text and desktop controls about 13px, card titles 24px. Mobile inputs retain
  16px to prevent automatic focus zoom. The stronger contrast is retained.
- Price filtering now accepts inclusive min/max values. Two native range handles
  share a rail and support pointer drag and keyboard arrows/Home/End. Numeric
  inputs allow exact prices. Bounds follow the store's maximum price, crossing
  handles clamp safely, and reset restores all products.
- Local browser checks: store 0165 with Fynd and SEK 100–200 showed 71 products;
  keyboard adjustment produced 101–199, crossing clamped to 199–199, and reset
  restored 1,240. Pointer-dragging the upper handle changed it to SEK 1,400.
- SVG/ICO favicons and an Apple touch icon reuse the site's existing v. mark.
- Review cards flip only for matched ratings. The review endpoint resolves an
  existing store/product and the exact selected source path; it does not accept
  arbitrary upstream URLs or substitute another vintage. Review text is loaded
  on demand and rendered as text, with attribution and source link.
- D1 migration 0002 adds a separate per-source review-text cache. Bulk imports
  remain text-free. New uncached lookups have a persistent budget of 200/day and
  a maximum of ten upstream pages. Existing cached reviews are shared by stores.
- Browser checks verified an actual review on desktop and mobile, keyboard
  return via Escape, and no document overflow at 320, 390 and 768px.
- Live verification exposed mixed cached HTML and JavaScript during rollout.
  The deploy build now copies static sources to ignored `data/deploy-public/`,
  hashes CSS/JS contents into filenames, rewrites the module import and HTML,
  and deploys that coherent asset graph. Old and new clients can no longer use
  the same JavaScript URL for different application versions.
- Fixed mirrored card faces by explicitly swapping visibility at the midpoint
  of a positive-scale animation instead of depending on CSS 3D backface hiding.
  Verified Dom Pérignon's review and return to the front, including at 390px
  with no horizontal overflow. Reduced-motion mode swaps immediately. Source
  line-break tags render as newlines while the review remains plain text.
- Store placement is a separate GET at
  `/sb-api-ecommerce/v1/stockbalance/store/{storeId}/{productId}/`.
  Confirmed live response: Dom Pérignon (3959), store 0165, shelf `27-03-01`.
  Systembolaget's frontend displays the first two parts (section 27, shelf 03).
  This endpoint also responds without a subscription key; the existing key is
  sent when configured. Product search responses do not contain this placement.
- `/api/placement` checks membership in the selected store snapshot, validates
  the upstream store/product identity, and caches valid responses (including
  missing placements) by store and product for six hours. Migration 0003 adds
  the D1 cache; a persistent daily budget allows at most 2,000 new lookups.
  Upstream errors are not cached as missing locations.
- Frontend placement requests start only near the viewport, with at most two
  in flight. Results and requests are reused across filtering; detached cards
  are skipped. Cards show section/shelf signs or a clear unavailable fallback.
  Local browser verification: Dom Pérignon changed from 27/03 in Folkungagatan
  to 02/04 in Fältöversten. At 390px both signs fit without page overflow and
  remain visible after opening and closing the review.

### Weekly incremental rating updates (2026-12-13)

- Live probes confirmed default/empty `sortOrder` equals
  `WineBottleActivityPublished desc` on the first 50 results. Explicit descending
  publication-date order is used by the scheduled importer. `pageIndex` is an
  item offset; the worker reads 25 records per step.
- Migration 0004 adds a leased singleton job, staged source records and a durable
  rematch queue. The initial cutoff is seven days before the last complete
  import; later cutoffs use the last successfully imported publication date.
  The cutoff day is included in full. Changed first-page membership/total
  restarts staging before publishing; existing source paths are never replaced.
- The deployed registry indexes numeric Systembolaget references. New records
  without them are skipped, since they cannot be matched to store products.
- New records, a rating revision and affected-item queue are published together
  in one D1 transaction. Store-page writes check this revision and retry if a
  concurrent import changed it. Rematching preserves product data and uses the
  existing vintage/identity/volume rules. No Systembolaget fetch is involved.
- Final success updates snapshot rating metadata without altering the store's
  `fetchedAt`. Watermark/last success advance only after rematching completes.
  A minute tick resumes bounded steps; Monday 03:00 UTC is the weekly schedule.
  Failed steps replay the last durable checkpoint with exponential backoff.
- Initial production catch-up completed on 2026-12-13: ten pages plus head
  verification, 137 newly indexed source paths and 85 rematched store products.
  The displayed registry now contains 27,932 assessments. Store 0165 retains
  1,240 products and its original November 10 catalog timestamp; 0102 retains
  1,365 products and its November 29 timestamp. No Systembolaget requests were
  used for this catch-up. The first automatic weekly run is December 14 03:00
  UTC. Both configured triggers were confirmed through Cloudflare's API.

### Size and budget filters

- Added size filtering using existing `volume` (ml) in every saved snapshot:
  all sizes, exactly 750ml, at least 750ml, or positive sizes below 750ml.
  This is a volume filter, not an inferred bottle/box packaging classification.
  It applies before rating sorting and the 40-card display limit, and reset
  clears it. No catalog refresh or additional upstream calls are required.
- Ranges above SEK 1,000 reserve positions 0–50% for SEK 0–500, with the upper
  half covering SEK 500 to the store ceiling. Smaller ranges stay linear.
  The same forward/inverse mapping drives both thumbs, the selected rail and
  nearest-thumb clicks. Labels show the midpoint and store maximum. Keyboard
  arrows change actual prices by SEK 1; PageUp/Down by SEK 25. Numeric inputs
  retain exact prices and handles clamp at each other.
- Browser checks in Fältöversten: 75cl at <=250kr returned 803 products, all
  displayed cards 75cl. ArrowLeft changed 250 to 249 and ArrowRight restored
  250. Pointer dragging moved the upper thumb from the first quarter to the
  midpoint (about SEK 500). Reset restored all 1,365 products. No document
  overflow at 320px or 390px; desktop and mobile filter layouts inspected.
- Production verification of the size-filter deployment exposed an exhausted
  D1 daily read quota. The earlier weekly source-membership UPDATE used only
  the generation prefix of `reviews_source`: SQLite's TEXT affinity on the
  correlated `path` column prevented the JSON expression key from being used.
  This scanned a generation per staged review. Removing that affinity with
  unary `+` enables the full `(generation, expression)` lookup; an EXPLAIN QUERY
  PLAN regression check verifies both keys. D1 quota errors now return HTTP 503,
  Retry-After and a Swedish reset-time message. The already-consumed free quota
  cannot be restored by a code deploy and resets at midnight UTC (01:00 CET).
