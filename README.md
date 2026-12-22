# Druvkollen

Druvkollen är en prototyp som kombinerar Systembolagets butikssortiment med
Munskänkarnas Vinlocus-bedömningar. [Produktionssidan](https://druvkollen.se)
körs på Cloudflare Workers med D1. Gränssnittet är vanlig HTML, CSS och JavaScript
och delas av produktionsversionen och den lokala Node-servern.

## Kom igång från en ny klon

Använd Node 24, samma version som GitHub Actions. Node-servern och de lokala
importskripten kräver minst Node 22.13. `npm ci` installerar Wrangler för
Cloudflare-bygget och den lokala Worker-miljön.

```sh
npm ci
npm test
npm run check:cloudflare
npm run dev
```

Öppna [localhost:3000](http://localhost:3000). Testerna och Worker-bygget kan
köras utan API-nyckel, importerad data eller Cloudflare-inloggning. Om sidan
visar ”Data saknas” i en ny klon behöver du lägga till en lokal vinlista.
Git innehåller varken `.env` eller filerna under `data/`.

### Välj lokal miljö

| Kommando | Lagring | Använd för |
| --- | --- | --- |
| `npm run dev` | JSON-filer och SQLite under `data/` | Gränssnittet, lokal import och matchning |
| `npm run dev:cloudflare` | Lokal D1 under `.wrangler/` | Worker-API:t, pågående butiksjobb och schemalagd synk. Se [lokal Cloudflare-testning](#lokal-cloudflare-testning) för att fylla databasen. |

### Lägg till en lokal vinlista

Om du redan har arbetat på en annan dator kan du kopiera över `data/stores.json`,
`data/snapshots/` och vid behov `data/vinlocus.sqlite` och `data/store-*.json`
från den gamla arbetskopian. En sparad vinlista kan visas utan API-nyckel.

För att bygga upp datan från källorna, skapa `.env` från `.env.example` och
lägg in din Systembolaget-nyckel där. Vinlocus kräver ingen nyckel. Den fulla
importen kan ta flera minuter och går att återuppta.

```sh
cp .env.example .env
# Fyll i SYSTEMBOLAGET_API_KEY i .env innan du kör kommandona nedan.
npm run import:vinlocus -- --all
npm run sync:store -- --store 0165
npm run dev
```

Butik `0165` är Folkungagatan 56. Vinlistan sparas i `data/snapshots/0165.json`.
`npm run seed` kräver en äldre lokal provfil under `probe-results/` och används
för att återskapa det ursprungliga provurvalet.

## Hitta i koden

- [`public/`](public/) innehåller gränssnittet. Pris, filter och sortering finns i [`public/wine-list.js`](public/wine-list.js).
- [`server.mjs`](server.mjs) är det lokala Node-API:t. [`lib/match.mjs`](lib/match.mjs) delas av båda servermiljöerna och matchar produkter mot bedömningar.
- [`cloudflare/worker.mjs`](cloudflare/worker.mjs) är produktions-API:t. Butikshämtningen ligger i [`cloudflare/jobs.mjs`](cloudflare/jobs.mjs), veckosynken i [`cloudflare/rating-sync.mjs`](cloudflare/rating-sync.mjs) och D1-schemat i [`migrations/`](migrations/).
- [`test/`](test/) innehåller testerna. [`API-FINDINGS.md`](API-FINDINGS.md) samlar historiska API-observationer och driftanteckningar.

## Hur hemsidan fungerar

- ”Byt butik” öppnar sökning på ort, namn, adress och fyrsiffrigt butiksnummer.
  Butikslistan cachelagras ett dygn; ombud och spärrade butiker filtreras bort.
  Ditt senaste lyckade val sparas i webbläsaren. Standard är Folkungagatan 56 (0165).
- Sidöppning läser `GET /api/wines?storeId=0165`. Produkterna och deras matchade
  betyg läses från D1 i produktion och från `data/snapshots/0165.json` i Node-servern.
  Node-servern stöder även `data/snapshot.json` för butik 0165.
- Vid butiksbyte ersätts vinlistan av en laddningsvy med den valda butikens namn.
  Första hämtningen förklaras och framsteg visas; den förra butikens kort är dolda.
  Vid fel går sidan tillbaka till den tidigare butiken.
- Butiksdialogen har fast höjd och scrollar resultaten, så den står still när
  sökträffarna ändras. Gamla träffar ersätts först när det nya svaret är klart.
- ”Uppdatera butiken” gör `POST /api/load?storeId=0165`. Servern hämtar **alla** produktsidor
  från Systembolaget, kontrollerar täckningen och matchar mot senaste kompletta
  generationen i D1 eller lokal SQLite. En butiksuppdatering använder det sparade betygsregistret.
- Produkterna hämtas i namnordning. Lika namn kan ge överlapp vid sidgränser;
  vid luckor kompletteras därför hämtningen i omvänd namnordning. Det unika
  produktantalet måste matcha källans totalantal innan underlaget används.
- `GET /api/status?storeId=0165` visar pågående hämtning och betygsimport. Misslyckad
  uppdatering lämnar den tidigare vinlistan kvar. Den lokala Node-servern kör en
  butikshämtning åt gången med minst en minut mellan uppdateringar av samma butik.
  I produktion gäller [appens gränser och D1-kvoten](#d1-gratisnivå-i-produktion).
- Sortering och filter omfattar **alla** hämtade produkter innan de första 40
  korten visas. ”Visa fler viner” visar 40 till ur samma lokala resultat, utan
  nya API-anrop. Topplistan är inte längre begränsad till första produktsidan.
- Gränssnittet märker full täckning med ”Hela butiken” först när ett komplett
  butiksunderlag matchats mot ett komplett betygsregister. Äldre provurval får
  tydlig text om begränsad täckning.
- Accepterar bara numeriska artikelreferenser och kontrollerar namn/producent
  och volym. Namnmatchningen är en försiktig heuristik, inte en garanti.
- Föredrar bedömning för samma årgång; annan årgång märks tydligt. Vid flera
  bedömningar väljs den senast publicerade inom samma prioritet, inte den högsta.
- Druvor visas när produktens uppgifter från Systembolaget innehåller dem.
  En matchad Vinlocus-bedömning för samma årgång kan fylla i uppgiften.
  Druvor från Systembolaget blir tillgängliga i sparade butikslistor när
  sortimentet uppdateras som vanligt. Druvfiltret finns under ”Fler filter”
  och använder druvorna som visas på korten.
- Prisvärdhet visas separat från kvalitetspoängen: 1 = Prisvärt,
  2 = Mer än prisvärt, 3 = Fynd. Värdet 0 döljs tills vidare eftersom sök-API:t
  använder det både när detaljsidan visar ”Ej prisvärt” och när klassning saknas.
  Saknat värde ger ingen etikett. Äldre sparade listor hanteras på samma sätt utan
  ny import eller extra detaljsidesanrop. Prisvärdhetsfiltret väljer exakt omdöme
  och kombineras med övriga filter över hela butikslistan. Etiketten hämtas
  från samma recension och årgång som poängen. Priset vid provningen visas på
  recensionssidan när det finns. Detta är källans historiska omdöme, inte en ny
  beräkning på dagens pris.
- Klicka eller tryck på ett betygsatt kort (eller ”Läs recension”) för att vända
  till recensionen. Texten hämtas först när den öppnas och exakt källsökväg måste
  matcha den valda bedömningen. Årgångsmarkering, källänk och attribution visas.
  Tangentbord fungerar via knapparna och Escape vänder tillbaka. Reducerad rörelse
  respekteras. Kort utan säker bedömning har ingen recensionsbaksida.
- Prisfiltret har min- och maxhandtag, tangentbordsstöd samt numeriska fält för
  exakta belopp. Hela butikens prisintervall visas som standard. Min kan inte
  passera max; ”Rensa filter” återställer hela intervallet. Filtret kombineras med
  prisvärdhet och övriga filter innan visningen delas upp i kortomgångar.
- ”Hela butiken” avser API:ets butikssortiment vid hämtningen, inte en garanti
  för fysiskt hyllsaldo eller att en viss årgång står i butiken.

### Uppdatera data från terminalen

```sh
# Förnya betygsregistret (behåller den tidigare kompletta generationen).
npm run import:vinlocus -- --new --all

# Hämta vald butik och matcha mot SQLite-registret.
npm run sync:store -- --store 0165
npm run sync:store -- --store 0102

# Hämta bara butiksunderlaget, exempelvis medan importen pågår.
npm run sync:store -- --catalog-only

# Matcha det sparade underlaget utan produkt- eller betygsanrop.
# Butikslistan kan uppdateras om den är äldre än ett dygn.
npm run sync:store -- --use-cache
```

Butiksunderlaget sparas i `data/store-<butiksnummer>.json`. Den färdiga vinlistan skrivs
atomiskt till `data/snapshots/0165.json` (motsvarande sökväg per butik); servern ser även uppdateringar från
terminalkommandot utan omstart. Filerna är undantagna från Git.

## Importera Vinlocus till ett lokalt betygsregister

Importen körs i terminalen från projektmappen. Inga manuella filer eller
API-nycklar behövs för Vinlocus. Databasen skapas automatiskt i
`data/vinlocus.sqlite` och är undantagen från Git.

```sh
# Hämta högst tre nya sidor à 50 bedömningar.
npm run import:vinlocus

# Visa checkpoint och statistik, utan nätanrop.
npm run import:vinlocus -- --status

# Fortsätt med högst en ny sida, efter kontroll av tidigare sidor.
npm run import:vinlocus -- --max-pages 1

# Fortsätt hela den påbörjade importen (ca 553 sidor vid totalantal 27 630).
npm run import:vinlocus -- --all

# Starta en ny generation, exempelvis vid ändrad källdata.
# Tidigare generationer behålls i databasen.
npm run import:vinlocus -- --new

# Återförsök efter att ett importfel har undersökts och åtgärdats.
npm run import:vinlocus -- --retry-invalid --all
```

Standardkommandot är avsiktligt ett begränsat test, inte en fullständig import.
`--max-pages` räknar nya sidor; kontroller av redan sparade sidor tillkommer.
Importören gör normalt ett anrop åt gången med minst 750 ms mellan anropens
starter. `--concurrency 3` tillåter upp till tre samtidiga läsanrop, men starter
ligger fortfarande minst 750 ms isär. Sidor sparas alltid i källans ordning. En avslutad
fullständig generation förnyas med `--new --all`. Att bara köra `--all` igen
efter en slutförd import visar dess status utan nya anrop.

Vinlocus-parametern `pageIndex` är en **postoffset**: 0, 50, 100 för de första
tre sidorna à 50. Importören sorterar på `Name asc` och sparar varje sida och dess
checkpoint i samma SQLite-transaktion. Starta samma kommando igen efter nätfel
eller avbrott; redan sparade sidor behöver inte importeras på nytt. Ctrl+C avslutar
efter pågående sida.

Vid återupptagning hämtas första och senast sparade sidan igen och jämförs med
sparade fingeravtryck. Ändrat totalantal, överlappande sidor eller en
oväntat kort sida stoppar importen. Felaktiga generationer får status `invalid`;
kontrollera orsaken och starta vid behov med `--new`. En fullständig import
kontrollerar också första och sista sidan innan den får status `complete`.
Identiska bedömningar inom en sida lagras en gång: källan kan exponera samma
recension med olika bildposter. `processedRecords` räknar behandlade källposter,
`savedReviews` räknar unika bedömningar och `duplicateRecords` visar skillnaden.
Full täckning kontrolleras mot behandlade källposter. Överlapp mellan sidor
stoppar fortfarande importen och behöver undersökas.

Detta upptäcker flera vanliga pagineringsfel, men API:et ger oss ingen fryst
ögonblicksbild. Oförändrat totalantal och stabila gränssidor kan inte bevisa att
ingenting mitt i registret ändrades under hämtningen.

Registret lagrar namn, producent, artikelreferens, volym, årgång, poäng,
prisvärdhet, pris vid provningen, publiceringsdatum och källsökväg. Importformatet
är versionerat: ett äldre register utan prisvärdhet förnyas med `--new --all`.
Den breda importen sparar inga recensionstexter eller bilder. Separat från importen
hämtas öppnade recensioner vid behov och sparas i `review_text` i D1 (lokalt i
Node-servern används en minnescache). Källsökvägen är cachenyckel och delas mellan
butiker. Högst 200 nya recensionshämtningar per UTC-dygn tillåts i drift; redan
cachade texter kräver inga nya Vinlocus-anrop. Sökningen är begränsad till tio
sidor och visar aldrig text från en annan recension som reserv.
Indexet på artikelnummer kan läsas med `ReviewStore.findByArticles()`. Normalt
väljer det senaste **slutförda** generationen; en halvfärdig import ersätter inte
en tidigare komplett generation. Hemsidans butiksuppdatering använder detta index.

Det första sidtestet kan upprepas med `npm run probe:vinlocus`. Rapporten sparas
i `data/vinlocus-probe.json` och innehåller sidantal, fingeravtryck och överlapp.

## Verifiera

```sh
npm test
```

Testerna skyddar mot felaktig matchning mellan vinidentiteter, förpackningar och
årgångar samt fel vid offsetberäkning, återupptagning, databastransaktioner,
ändrat källinnehåll och upprepade sidor. Se `API-FINDINGS.md` för API-observationer.

## GitHub och produktion

Projektet finns på [GitHub](https://github.com/NilsJon/vinkollen). GitHub Actions
installerar låsta beroenden, kör tester och bygger Worker-paketet utan publicering.
Nycklar, databaser och datadumpar är ignorerade av Git.

### Cloudflare-deployment

Appen körs som Worker `vinkollen` med statiska filer från `public/` och en separat
D1-databas. `druvkollen.se` och den tidigare adressen `vin.goodbearconsulting.se`
är konfigurerade som Custom Domains i `wrangler.jsonc`. Workern omdirigerar
den tidigare adressen permanent till `druvkollen.se` och behåller sökväg och
parametrar.

Wrangler kör `npm run build` före publicering och lokal Cloudflare-preview.
Bygget kopierar statiska filer till ignorerade `data/deploy-public/` och använder
innehållshashade namn för CSS och JavaScript, inklusive modulimporter. Det
förhindrar att webbläsarens cache blandar olika kodversioner vid en uppdatering.

Push till `main` publicerar automatiskt genom Cloudflare Workers Builds. Kör
`npm test` och `npm run check:cloudflare` före ändringar som ska publiceras.
`npm run deploy` är alternativet för manuell publicering och kräver en
Cloudflare-inloggning via `npx wrangler login`. Kodpublicering använder den
befintliga D1-databasen och serverhemligheten. Databasmigrering och import körs
separat när de behövs.

Serverhemligheten hanteras separat och ska aldrig skrivas i källkod eller Git:

```sh
npx wrangler secret put SYSTEMBOLAGET_API_KEY
```

### D1-gratisnivå i produktion

- Cloudflares konto har **5 miljoner lästa rader och 100 000 skrivna rader per
  UTC-dygn**. Indexuppdateringar kan räknas som extra skrivningar. Dagskvoten
  återställs kl. 00.00 UTC (01.00 svensk vintertid, 02.00 sommartid).
  [Cloudflares D1-kvoter](https://developers.cloudflare.com/d1/platform/pricing/)
- Druvkollen begränsar nya butiksjobb till **20 per UTC-dygn** och **ett per butik
  och timme**. Läsning av en redan sparad butik förbrukar läskvot men startar inget nytt jobb.
- Kör experiment mot lokal D1. För en driftkontroll kan du läsa
  [status för butik 0165](https://druvkollen.se/api/status?storeId=0165).
  `refresh` visar butikshämtningen och `ratingsSync` visar den schemalagda betygssynken.
  När dagskvoten nås kan API:t svara med HTTP 503 och visa när den återställs.
- Inför en avsiktlig produktionsimport, kontrollera dagens förbrukning i
  Cloudflare. Den första importen skrev **87 814 rader inklusive index**.
  Se [driftanteckningarna](API-FINDINGS.md#cloudflare-deployment-2026-12-01).

### Lagring och hämtning i drift

- Betyg, butiksregister och färdiga butikslistor ligger i D1.
- `/api/load` startar ett beständigt jobb och svarar med HTTP 202. Webbläsaren
  avancerar jobbet i omgångar med högst fem parallella produktsidor och får
  uppdaterat förlopp i varje svar. Ett cron-jobb varje minut kan fortsätta även
  om fliken stängs.
- Ett databaslås för varje jobb hindrar samtidiga körningar från att skriva över
  varandra. En omgång får upp till tre försök, med färre parallella sidor om
  Systembolaget begränsar anropen. Antal och första sidans identitet verifieras
  innan pekaren till den färdiga listan byts atomiskt.
- Vid överlappande produkter används omvänd sortering för att hitta saknade
  produkter. Redan sparade produkter hoppar över ny betygsmatchning under den
  kontrollen. Ofullständiga listor publiceras aldrig över den tidigare listan.
- Nya Vinlocus-bedömningar med Systembolaget-artikelnummer hämtas automatiskt
  varje måndag kl. 03.00 UTC (04.00 svensk vintertid, 05.00 sommartid).
  Första körningen hämtar ikapp från den senaste kompletta registerimporten.
  Publiceringsdatum sorteras fallande och hämtningen inkluderar sju dagars
  överlapp. Befintliga källsidor ändras inte; gamla recensioner genomsöks inte.
- Veckojobbet sparar en sida åt gången och fortsätter på minutkörningarna.
  Första sidan kontrolleras igen innan nya bedömningar förs in. D1-lås,
  transaktioner och återförsök med ökande väntetid skyddar vid avbrott.
  Endast berörda viner i publicerade eller pågående butiksjobb matchas om;
  ingen ny sortimentshämtning görs från Systembolaget. Butikspriser, bilder,
  sortiment och deras ursprungliga hämtningstid behålls.
- `/api/status` visar `ratingsSync` med fas, fel, senaste lyckade uppdatering,
  nästa körning samt antal nya bedömningar och ommatchade butiksprodukter.
  Senaste lyckade datum och vattenmärke flyttas först när alla steg är klara.
  Schemat ligger i `wrangler.jsonc`; ingen separat server eller extern
  schemaläggare behövs. Små steg begränsar CPU-arbetet per Worker-körning;
  kontoövergripande gratiskvoter gäller fortfarande.
- Butiksregistret uppdateras tills vidare manuellt. Sparade butikslistor
  uppdateras via knappen i appen. Koddeployment hämtar inte om sortimentet.
- Tidigare registergenerationer och butiksresultat behålls för att skydda pågående
  jobb och tidigare kompletta listor. Vid längre drift behöver gamla, oanvända
  generationer gallras efter säkerhetskopiering; lagringen är inte obegränsad.

### Lokal Cloudflare-testning

Bygg först upp [den lokala vindatan](#lägg-till-en-lokal-vinlista) så att du
har `data/stores.json`, ett komplett betygsregister och en sparad vinlista.
Exporten skapar `data/cloudflare/seed.sql` med den senaste kompletta
betygsgenerationen och kompletta vinlistor som matchats mot samma generation.
Om exporten visar `snapshots: 0`, kör `npm run sync:store -- --store 0165` igen
och gör en ny export.

```sh
npm run export:cloudflare
npm run db:local
npm run seed:cloudflare:local > /tmp/vinkollen-seed-local.log
npm run dev:cloudflare
```

Öppna den lokala adress Wrangler skriver ut. Vill du testa nya hämtningar
från Systembolaget i Worker-miljön, lägg `SYSTEMBOLAGET_API_KEY` i `.dev.vars`
i projektroten. Filen ignoreras av Git. En importerad vinlista kan visas utan nyckeln.

### Migrering och import i produktion

För ny databas eller avsiktlig uppdatering av driftdata:

```sh
npm run db:remote
npm run seed:cloudflare:remote > /tmp/vinkollen-seed-remote.log
```

`db:remote` applicerar väntande migreringar på produktionsdatabasen. Kör
`seed:cloudflare:remote` när du avsiktligt vill publicera den exporterade datan.
En importerad vinlista ersätter den publicerade listan för den butiken.
Registergenerationen aktiveras sist. Övriga butikslistor behåller sin tidigare
betygsgeneration tills de uppdateras.

Officiell dokumentation: [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/),
[Workers-gränser](https://developers.cloudflare.com/workers/platform/limits/) och
[D1:s gratisnivå](https://developers.cloudflare.com/d1/platform/pricing/).
