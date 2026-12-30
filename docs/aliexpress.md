# AliExpress automatiniai užsakymai (dropshipping) – stiklutamsinimas.eu/admin/aliexpress

Kai klientas apmoka tiekėjo (AliExpress) prekę kortele ar el. bankininkyste, svetainė **pati sukuria užsakymą jūsų AliExpress paskyroje kliento adresu**. Prekė keliauja tiesiai klientui. Jums atkeliauja laiškas su AliExpress užsakymo numeriu, o jei nepavyko – su priežastimi.

AliExpress programėlė: **Stiklu Tamsinimas Shop**, App Key **564076** (openservice.aliexpress.com → App Console).

## Vieną kartą – nustatymai

### 1. Cloudflare: KV saugykla

1. **Cloudflare → Storage & Databases → KV → Create** (Workers KV), pavadinimas `parduotuve` → Create.
2. **Workers & Pages → stiklutamsinimas → Settings → Bindings → Add → KV namespace**:
   Variable name **`PARDUOTUVE_KV`**, KV namespace – `parduotuve` → Save.

Čia saugomas AliExpress prisijungimas ir užsakymai su tiekėjo prekėmis (120 d.).

### 2. Cloudflare: AliExpress slaptas raktas

1. **openservice.aliexpress.com → App Console → Stiklu Tamsinimas Shop → Manage → App Secret → View** – nukopijuokite.
2. **Cloudflare → stiklutamsinimas → Settings → Variables and Secrets → Add**: tipas **Secret**, pavadinimas **`ALIEXPRESS_APP_SECRET`**, reikšmė – nukopijuotas raktas.
3. **Deployments → naujausias → Retry deployment** (nustatymai įsigalioja po naujo diegimo).

App Secret niekam nerodykite ir neįrašykite į GitHub.

### 3. Prijunkite AliExpress paskyrą

1. **stiklutamsinimas.eu/admin/aliexpress** → prisijunkite su GitHub (kaip /admin).
2. **Prijungti AliExpress** → prisijunkite ta AliExpress paskyra, kuria pirksite prekes → patvirtinkite.
3. Grįžę matysite „✅ AliExpress prijungtas“.

> Programėlė **Online** (patvirtinta 2026-12-06): prieigos raktas galioja 30 d. ir atsinaujina automatiškai, bet ne ilgiau kaip **60 dienų**
> nuo prijungimo. Tada /admin/aliexpress → **Prijungti iš naujo** (data matoma puslapyje).
> **Priminimas:** likus 7 d. ir 1 d. (ir jei pasibaigtų) svetainė atsiunčia laišką „Atnaujinkite AliExpress prisijungimą“
> (kasdien tikrina GitHub Actions `.github/workflows/aliexpress-priminimas.yml` → `/api/aliexpress/priminimas`).

### 4. (Nebūtina) Automatinis apmokėjimas AliExpress

Be jo AliExpress užsakymas sukuriamas **neapmokėtas** – apmokate patys: aliexpress.com → Mano užsakymai → „Laukia apmokėjimo“ (galima kelis iš karto).

Kad apmokėtų automatiškai:
1. AliExpress paskyroje įjunkite **Auto-pay** ir susiekite **PayPal** (AliExpress Open Platform dokumentacija → DropShippers → FAQ → „How to use API Pay“). Tai darote patys.
2. Cloudflare kintamasis **`ALIEXPRESS_AUTO_PAY`** = `1` → Retry deployment.

AliExpress automatiškai moka JAV doleriais (USD) per PayPal.

## Kasdien

- **Kortele / el. bankininkyste apmokėti užsakymai** – užsakomi automatiškai. Gaunate laišką „AliExpress užsakymas sukurtas“ (be Auto-pay – apmokėkite jį AliExpress).
- **Pavedimu apmokėti** – gavę pinigus, /admin/aliexpress → užsakymas → **Užsakyti AliExpress**.
- **Laiškas „DĖMESIO: AliExpress užsakyti nepavyko“** – jame parašyta priežastis. Pataisykite ją ir spauskite **Užsakyti AliExpress** arba užsakykite rankiniu būdu.
- Bandomieji mokėjimai (Stripe `sk_test_…`, `PAYSERA_TEST=1`) AliExpress **neužsakomi**.

## Kainos – antkainis lieka po VISŲ išlaidų

AliExpress prekių kaina skaičiuojama automatiškai (`src/lib/pricing.ts`), kad sumokėjus viską jums liktų antkainis (numatytasis **15 %**):

| | |
|---|---|
| **savikaina** | prekė (AliExpress kaina su PVM) + pigiausias siuntimas į Lietuvą + **3 € muitas**, jei siunčiama ne iš ES |
| **pirkimas** | savikaina + PayPal valiutos keitimas (~4 %, Auto-pay moka USD) |
| **iš pardavimo kainos sumokama** | kortelės mokestis (~1,9 % + 0,25 €), pirkimas; pardavimo PVM – tik jei įjungtas (žr. žemiau) |
| **lieka jums** | ≥ pirkimas × antkainis (+ pastovus priedas) |

Pavyzdys: savikaina 36,77 € → kaina 45,99 € → kortelės mokestis 1,12 €, pirkimas 38,24 € → **lieka 6,63 €** (17 %).

**Pardavimo PVM išjungtas** (2026-12): taikoma smulkiojo verslo schema (SVS) – kol apyvarta Lietuvoje ≤ 45 000 €/m., PVM pardavimams neskaičiuojamas. Viršijus ribą – `salesVat: 0.21` faile `src/lib/pricing.ts` (PVM skaičiuojamas nuo to mėnesio, kai riba viršyta; kainos padidės ~21 %).

- Importuojant (/admin/importas) kaina iškart skaičiuojama taip pat, su importo puslapyje nustatytu antkainiu.
- Antkainį, priedą ir apvalinimą rasite /admin → prekė („Antkainis, % (AliExpress prekėms)“). Kainos lauko AliExpress prekėms keisti neverta – ji perskaičiuojama.
- /admin/aliexpress → „Prekės variantai“ rodo kiekvieno varianto savikainą, jūsų kainą ir kiek lieka.
- Užsakant AliExpress parenkamas tas pats pigiausias siuntimo būdas, nuo kurio skaičiuota kaina.
- Keli AliExpress variantai be kodo – kaina pagal brangiausią (kad nebūtų nuostolinga); įrašius kodus – kiekvienam variantui sava kaina.
- Dydžiai (pardavimo PVM, kortelės mokestis, valiutos keitimas, muitas) – `COSTS` ir `DUTY_EUR` faile `src/lib/pricing.ts`.

## Kainos ir likučiai – atsinaujina patys

Kasdien ryte ir iškart pakeitus prekes (GitHub Actions `.github/workflows/aliexpress-kainos.yml` → `scripts/aliexpress-kainos.mjs`):

- **Pasikeitė prekės kaina, siuntimas ar muitas** – jūsų kaina perskaičiuojama.
- **Prekės / varianto AliExpress nebėra** – pažymima „Laikinai neturime“ (nupirkti negalima). Kai vėl atsiranda – grąžinama.
- **Savikaina pasikeitė daugiau nei 2,5 karto** – nekeičiama (gali būti klaida), tik įrašoma ataskaitoje.
- Laiškai apie kainas nesiunčiami. Ataskaita: GitHub → Actions → „AliExpress kainos“ → paskutinis paleidimas. Svetainė atsinaujina per kelias minutes.

Ką „neturime“ pažymėjote patys – kainų patikra neliečia.
Paleisti ranka: GitHub → Actions → „AliExpress kainos“ → Run workflow.

## Prekės su variantais (spalva, dydis)

Jei AliExpress prekė turi kelis variantus, svetainė turi žinoti, kurį pirkti:
1. /admin/aliexpress → **Prekės variantai** → įklijuokite prekės AliExpress nuorodą → **Rodyti variantus** (matysite ir kiekvieno varianto savikainą, iš kur siunčiama ir per kiek dienų – rinkitės ES sandėlį, jei yra).
2. Nukopijuokite reikiamo varianto **kodą** (pvz. `14:193#Black;5:100014064`).
3. /admin → Parduotuvė – prekės → prekė → **AliExpress varianto kodas** (prekei) arba prie kiekvieno jūsų varianto → Save.

Jei AliExpress prekė turi vieną variantą – nieko įrašyti nereikia.

## Pirkėjo adresas

Pristatymui iš tiekėjo krepšelyje privalomi: adresas, miestas, **pašto kodas** ir **apskritis** (AliExpress be jų užsakymo nepriima). Telefonas siunčiamas su +370.

Jei AliExpress atmestų adresą dėl apskrities („Please select a State/Province/County“) – pataisykite pavadinimus `src/server/shop/aliexpress.ts` → `AE_PROVINCES` (arba parašykite man).

## Techniškai

| Failas | Kas |
|---|---|
| `src/server/shop/aliexpress.ts` | AliExpress API: parašas (HMAC-SHA256), prisijungimas (OAuth), raktų atnaujinimas, `aliexpress.ds.product.get`, `aliexpress.ds.order.create` |
| `src/server/shop/dropship.ts` | Užsakymų įsiminimas (KV), užsakymas AliExpress po apmokėjimo, laiškai |
| `src/server/shop/admin.ts` | /admin/aliexpress prisijungimo patikra, apsauginis slapukas |
| `functions/api/aliexpress/*` | `prijungti`, `callback`, `busena`, `preke`, `uzsakyti`, `priminimas`, `kainos` (tik GitHub Actions, OIDC) |
| `scripts/aliexpress-kainos.mjs` | Kainų ir likučių patikra (kasdien ir pakeitus prekes) |
| `src/lib/pricing.ts` | Savikaina (prekė + siuntimas + muitas) ir pardavimo kaina |
| `src/server/shop/oidc.ts` | GitHub Actions rakto (OIDC) patikra |
| `src/pages/admin/aliexpress.astro` | Administravimo puslapis |
| `src/pages/vidinis/tiekejai.json.ts` | Vidinis tiekėjų sąrašas serveriui (iš naršyklės nepasiekiamas – `functions/vidinis/[[path]].ts`) |

Callback URL AliExpress programėlėje: `https://stiklutamsinimas.eu/api/aliexpress/callback`.
