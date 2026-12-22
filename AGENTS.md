# Vinkollen

- Använd [README:s lokala startinstruktioner](README.md#kom-igång-från-en-ny-klon). Testa ändringar i produktions-API:t, butiksjobb och schemalagd synk mot [lokal D1](README.md#lokal-cloudflare-testning). `npm run dev` kör ett separat Node-API med SQLite och JSON.
- Kör `npm test` för kodändringar och `npm run check:cloudflare` när Worker-koden, dess konfiguration eller frontendbygget ändras.
- Produktions-D1 kör på gratisnivån. Använd lokal D1 och simulerade API-svar för upprepade tester och prestandamätningar. Kontrollera hur ändringar i hämtning och synk påverkar lästa och skrivna rader, även vid återförsök. Se [D1-kvoterna](README.md#d1-gratisnivå-i-produktion).
- En push till `main` publicerar automatiskt. Kör publicering, `db:remote` och `seed:cloudflare:remote` endast när uppgiften omfattar motsvarande produktionsändring.
- Vid ändringar av butikshämtningen ska den senast verifierade vinlistan gå att läsa tills nästa kompletta lista har verifierats. Testa överlappande produktsidor och återupptagning från sparat förlopp lokalt.
