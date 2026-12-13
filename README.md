# Vinkollen

En lokal prototyp som kombinerar Systembolagets butiksurval med Munskänkarnas
Vinlocus-bedömningar. Svenskt gränssnitt, sökning, vintyper, prisfilter,
ekologiskt, årgångsfilter och sortering. Byggd med Node.js och vanlig HTML/CSS/JS;
inga externa paket behövs.

## Starta

Kräver Node.js 22.13 eller senare. Importören använder Nodes inbyggda SQLite-stöd
(Node kan skriva en `ExperimentalWarning` för SQLite); inga npm-paket behöver installeras.

```sh
cp .env.example .env
# Lägg till din Systembolaget-nyckel i .env.
npm run dev
```

Öppna http://localhost:3000. Nyckeln används bara på servern. `.env`, lokala
API-svar och den hämtade datan ignoreras av Git. Lägg aldrig nyckeln i frontendkoden.

För första datan i ett nytt checkout: importera hela Vinlocus-registret och hämta
butiken. Dessa kommandon körs från projektmappen:

```sh
npm run import:vinlocus -- --all
npm run sync:store
```

Den nuvarande arbetsmappen har dessutom en lokal ögonblicksbild. Den kan visas
utan API-nyckel. `npm run seed` återskapar den från den ursprungliga
`probe-results/systembolaget-store-0165-page-1.json` och nya Vinlocus-uppslag;
det kommandot kräver den lokala provfilen och är valfritt.

## Hur hemsidan fungerar

- ”Byt butik” öppnar sökning på ort, namn, adress och fyrsiffrigt butiksnummer.
  Butikslistan cachelagras ett dygn; ombud och spärrade butiker filtreras bort.
  Ditt senaste lyckade val sparas i webbläsaren. Standard är Folkungagatan 56 (0165).
- Sidöppning läser `GET /api/wines?storeId=0165` från vår server. Produkten och dess redan
  matchade betyg finns i `data/snapshots/0165.json`; inga produkt- eller betygsanrop behövs.
  Det äldre `data/snapshot.json` stöds som reserv för just butik 0165.
- Vid butiksbyte ersätts vinlistan av en laddningsvy med den valda butikens namn.
  Första hämtningen förklaras och framsteg visas; den förra butikens kort är dolda.
  Vid fel går sidan tillbaka till den tidigare butiken.
- Butiksdialogen har fast höjd och scrollar resultaten, så den står still när
  sökträffarna ändras. Gamla träffar ersätts först när det nya svaret är klart.
- ”Uppdatera butiken” gör `POST /api/load?storeId=0165`. Servern hämtar **alla** produktsidor
  från Systembolaget, kontrollerar täckningen och matchar mot senaste kompletta
  generationen i SQLite. Inga Vinlocus-anrop görs vid butiksuppdatering.
- Produkterna hämtas i namnordning. Lika namn kan ge överlapp vid sidgränser;
  vid luckor kompletteras därför hämtningen i omvänd namnordning. Det unika
  produktantalet måste matcha källans totalantal innan underlaget används.
- `GET /api/status?storeId=0165` visar pågående hämtning och betygsimport. Misslyckad
  uppdatering lämnar den tidigare vinlistan kvar. Minst en minut krävs mellan
  uppdateringar av samma butik via webbservern. Bara en butikshämtning körs åt gången.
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
- Prisvärdhet visas separat från kvalitetspoängen: 1 = Prisvärt,
  2 = Mer än prisvärt, 3 = Fynd. Värdet 0 döljs tills vidare eftersom sök-API:t
  använder det både när detaljsidan visar ”Ej prisvärt” och när klassning saknas.
  Saknat värde ger ingen etikett. Äldre sparade listor hanteras på samma sätt utan
  ny import eller extra detaljsidesanrop. Prisvärdhetsfiltret väljer exakt omdöme
  och kombineras med övriga filter över hela butikslistan. Etiketten hämtas
  från samma recension och årgång som poängen; priset vid provningen visas intill
  när det finns. Detta är källans historiska omdöme, inte en ny beräkning på dagens pris.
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

## GitHub och nästa steg

Projektet finns på [GitHub](https://github.com/NilsJon/vinkollen). GitHub Actions
installerar låsta beroenden, kör tester och bygger Worker-paketet utan publicering.
Nycklar, databaser och datadumpar är ignorerade av Git.

### Cloudflare-deployment

Appen körs som Worker `vinkollen` med statiska filer från `public/` och en separat
D1-databas. Domänen konfigureras i `wrangler.jsonc` som Custom Domain:
`vin.goodbearconsulting.se`. Huvuddomänen påverkas inte.

Wrangler kör `npm run build` före publicering och lokal Cloudflare-preview.
Bygget kopierar statiska filer till ignorerade `data/deploy-public/` och använder
innehållshashade namn för CSS och JavaScript, inklusive modulimporter. Det
förhindrar att webbläsarens cache blandar olika kodversioner vid en uppdatering.

För att publicera kodändringar från denna dator:

```sh
npm ci
npm test
npm run check:cloudflare
git push origin main
```

Cloudflare Workers Builds är kopplat till repot: push till `main` testar och
publicerar automatiskt. GitHub Actions kör dessutom sina egna kontroller.
`npm run deploy` finns kvar för manuell publicering; befintlig D1-data och
serverhemligheten bevaras. För manuell publicering från en ny dator behövs
`npx wrangler login` först. Använd Node 24 eller senare.

Serverhemligheten hanteras separat och ska aldrig skrivas i källkod eller Git:

```sh
npx wrangler secret put SYSTEMBOLAGET_API_KEY
```

### Lagring och hämtning i drift

- Betyg, butiksregister och färdiga butikslistor ligger i D1.
- `/api/load` startar ett beständigt jobb och svarar med HTTP 202. Webbläsaren
  avancerar jobbet en produktsida i taget och visar framsteg. Ett cron-jobb varje
  minut kan fortsätta ett jobb även om fliken stängs; då går hämtningen långsammare.
- Ett databaslås för varje jobb hindrar samtidiga körningar från att skriva över
  varandra. Timeout återförsöks upp till tre gånger på samma sida. Antal och första
  sidans identitet verifieras innan pekaren till den färdiga listan byts atomiskt.
- Vid överlappande produkter används omvänd sortering för att hitta saknade
  produkter. Ofullständiga listor publiceras aldrig över den tidigare listan.
- Delad anropsbegränsning tillåter högst 20 nya butiksjobb per UTC-dygn och en
  uppdatering per butik och timme. Läsning och byte till sparade butiker startar
  inga nya jobb. Cloudflares konto- och gratisgränser gäller därutöver.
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

### Import och lokal Cloudflare-testning

Exporten använder endast det senaste kompletta lokala betygsregistret samt
kompletta butikslistor som matchats mot samma generation. Recensionstexter och
API-nycklar ingår inte. SQL-filen sparas under ignorerade `data/cloudflare/`.
Importera aldrig rådatabasen med alla tidigare generationer.

```sh
npm run export:cloudflare
npm run db:local
npm run seed:cloudflare:local > /tmp/vinkollen-seed-local.log
npm run dev:cloudflare
```

För ny databas eller avsiktlig uppdatering av driftdata:

```sh
npm run db:remote
npm run seed:cloudflare:remote > /tmp/vinkollen-seed-remote.log
```

Importen skriver tiotusentals rader och index. Kör den inte vid varje deployment;
kontrollera D1:s dagskvoter innan större uppdateringar. Registergenerationen
aktiveras sist i exporten. Äldre butikslistor anger fortfarande sin egen
betygsgeneration tills de uppdateras. Befintliga driftjobb och deras listor raderas
inte av exporten. När en lokal snapshot importeras avsiktligt ersätter den dock
just den butikens publicerade lista.

Den ursprungliga Node-servern (`npm run dev`) finns kvar för offlineutveckling
med lokala JSON-filer och SQLite. Cloudflare-versionen testas med
`npm run dev:cloudflare` och använder en separat lokal D1-databas.

Officiell dokumentation: [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/),
[Workers-gränser](https://developers.cloudflare.com/workers/platform/limits/) och
[D1:s gratisnivå](https://developers.cloudflare.com/d1/platform/pricing/).
