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
- Prisvärdhet visas separat från kvalitetspoängen: 0 = Ej prisvärt, 1 = Prisvärt,
  2 = Mer än prisvärt, 3 = Fynd. Saknat värde ger ingen etikett. Etiketten hämtas
  från samma recension och årgång som poängen; priset vid provningen visas intill
  när det finns. Detta är källans historiska omdöme, inte en ny beräkning på dagens pris.
- Inga recensionstexter kopieras till gränssnittet. Bedömningen länkar till källan.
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
är versionerat: ett äldre register utan prisvärdhet förnyas med `--new --all`. Inga recensionstexter eller bilder sparas.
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

Projektet har `.gitignore` och en GitHub Actions-workflow som kör `npm test` vid
push och pull requests. Inga API-nycklar, butikslistor eller datadumpar följer med.
Skapa eller ange ett privat GitHub-repository och koppla dess URL som `origin`
innan den första pushen. Ingen remote är konfigurerad ännu.

Det här är en lokal utvecklingsserver som bara lyssnar på loopback. Innan publik
drift: klarlägg källornas återanvändningsvillkor, verifiera butikssortiment kontra
fysiskt lager, lägg till delad cache och anropsbegränsning, samt flytta serverns
fillagring till beständig lagring. För Cloudflare behöver serverrutterna anpassas
till en Worker och lagringen exempelvis till D1. Ingen hosting är provisionerad.


### Hostingförslag

För målet om gratis hosting är mitt förslag Cloudflare Workers för frontend och
API, med D1 för betygsregister, butikslistor och separata butikscacher. Workers
kan servera de befintliga HTML/CSS/JS-filerna tillsammans med API-rutterna. D1 har
en gratisnivå, men den faktiska förbrukningen behöver följas upp när appen körs.

Den nuvarande `node:http`-servern och dess lokala filskrivning är inte direkt
anpassade för denna miljö. Nästa hostingändring är därför konkret:

1. Flytta HTTP-rutterna till en Workers `fetch`-handler.
2. Ersätt filcacher och synkrona SQLite-anrop med D1-frågor och färdiga butiksresultat.
3. Flytta långvarig hämtning/import till återupptagbara jobb; sidöppning ska bara läsa cache.
4. Lägg API-nyckeln som serverhemlighet, importera den befintliga databasen och
   verifiera en privat förhandsvisning innan publik lansering.

Ingen hostingresurs är skapad. Officiell dokumentation:
[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
och [D1-priser och gratisnivå](https://developers.cloudflare.com/d1/platform/pricing/).
