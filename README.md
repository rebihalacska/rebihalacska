# rebihalacska

Pethő Rebeka oldala. Statikus HTML/CSS + vanilla JS, építés nélkül.

## Futtatás

```bash
python3 serve.py 8752        # http://0.0.0.0:8752 — a Tailscale IP-n is elérhető
```

## Élő oldal

- https://rebihalacska.vercel.app — a `github.com/rebihalacska/rebihalacska` `main` ágra
  push automatikusan deployol (Rebi saját Vercel projektje: `rebihalacska`). Nincs külön
  CLI deploy, nincs `vercel --prod`.

## Jelenlegi állapot

- **Fejléc kész** (desktop): kb. 12vh magas (clamp 96px–170px) krém sáv
  (`#efe8d8`, a Vass Lilla-oldal boxwood földje) a lap **teljes szélességében**,
  alatta vanília lap (`#f4eddf`, a Folk piros–zöld földje); minden szöveg sötét
  tinta (`#221d15`), a választóvonalak halk `#c6b9a1` hajszálak. Cím és számok
  nincsenek; a vörös kiemelőszín egyelőre félretéve (nincs vörös elem a lapon).
- A fejléc **hét egyenlő cellából** áll, széltől szélig (nincs oldalsó üres sáv):
  1. a **ház** (home, vektor ikon; hoverre a cella elsötétül, az ikon világos
  lesz, 280 ms), 2–6. a menüpontok — Koncertek, Projektek, Felvételek, Életrajz,
  Elérhetőség —, 7. a vízszintesen kettéosztott **nyelvváltó** (HU fent, EN lent;
  a sötét tömb EN választásakor lecsúszik, a kijelölt felirat vanília a sötéten).
- A fejléc `pushState` címei nyelv szerint önmagukat írják le: EN mellett
  `?lang=en`, magyarul tiszta út; a vissza/előre gomb a history-bejegyzés
  `?lang=` értékét követi. Minden aloldalon van egy rejtett (`sr-only`) `<h1>`
  (fordítva is), és oldalváltáskor a fókusz a `<main tabindex="-1">`-re kerül
  (`preventScroll`), hogy a képernyőolvasó bejelentse a váltást.
- A menüpontok feliratai (Libre Baskerville 700) vízszintesen középre igazítva, a
  stáblap fölött nem sokkal (a felirat és a
  stáblap teteje között ~13px). Alapból **nincs** fejléc-alatti vonal;
  kijelöléskor (hover / fókusz) és az **aktuális aloldal** menüpontján
  (`aria-current="page"`, a stáblap kirajzolva marad, amíg azon az oldalon
  vagyunk) öt fekete vonal fut a gomb bal választóvonalától a jobb széléig, a
  gomb aljára tapadva — az ötödik vonal a stáblap alsó vonala. A vonalak
  balról jobbra, fentről lefelé 68 ms-onként vízesésként nyílnak ki.
- A lap szövege magyar alapnyelvű. A **nyelvváltó újratöltés nélkül cseréli a
  szöveget**: minden lefordított elem `data-en` attribútumot visel, a `main.js`
  a tartalmát a helyén írja át (`HU` ↔ `EN`), a választást a `localStorage`
  (`site-language`) és a `?lang=` URL-paraméter őrzi (a másik lapokon is), a
  fejléc `data-lang` attribútuma mozgatja a sötét tömböt. Egyelőre a menüpontok,
  az oldalcímek és a ház `aria-label`-je van angolul; a többi szöveg fordítása
  később jön (ha nincs `data-en`, marad a magyar).
- **Főoldal** (`/`): tíz soros, görgethető ideiglenes rács fölött két elem:
  balra a `0328.jpg` (red dress, fuvola) **fix 3 oszlop × 4 sor** keretben
  (A1–C4, `cover`, fókusz az arcán: `object-position: 50% 20%`), a jobb széle a
  **C oszlop felétől az oszlop végéig** belefolyik a lapba (`.hero-frame::after`
  szélessége a keret 1/6-a, lineáris gradiens a `--bg` színig); jobbra, a
  maradék 1. sorban (D–G, mivel hét oszlop van) nagy, középre igazított
  **Pethő Rebeka** felirat (Libre Baskerville 400, `14.2cqw`). A kép a
  `assets/photos/0328.jpg` úton van (átmásolva a `data/photos/` munkapéldányból).
- **Aloldalak** (a fejléc öt menüpontja): `/koncertek/`, `/projektek/`,
  `/felvetelek/`, `/eletrajz/`, `/elerhetoseg/` — mindegyik saját `index.html`,
  fölül a közös fejléc, alatta csak az ideiglenes tervezőrács (a korábbi
  félrevezető oldalcímek törölve). A fejléc linkjei **kliensoldali
  tartalomcserével** váltanak (`history.pushState`, csak a `<main>` cserélődik;
  a fejléc és az aktív stáblap helyben marad): a régi tartalom 190 ms alatt
  felúszva elhalványul, az új alulról úszik be (~420 ms); `prefers-reduced-motion`
  alatt azonnali csere. Vissza/előre gombra (`popstate`) is működik; ha a
  `fetch` nem sikerül, hagyományos navigációra esik vissza.
- **Ideiglenes tervezőrács** (`.temp-grid`, `data-temp-grid`, `aria-hidden`,
  külön réteg, később törölhető): **10 sor** (A1…G10), görgethető oldal, hét
  oszlop A–G (a fejléc hét cellájával egyező szélesség), minden cella 1:1
  arányú; a cellák közepén a sakkjelölés (`A1`, `B1`, … `G10`) **nyugalmi
  állapotban láthatatlan, és csak akkor jelenik meg halványan (8% tinta,
  180 ms átmenet), amikor az egér a cellában van**. A lap magassága 10 × cella
  (`main.js` állítja), a fejléc és a rács szélessége azonos
  (`scrollbar-gutter: stable`). Átméretezéskor újraépül.
- **Betűkészlet:** **Libre Baskerville** az egész lapon, három statikus vágásban:
  `fonts/librebaskerville-400.woff2`, `fonts/librebaskerville-700.woff2` és
  `fonts/librebaskerville-400-italic.woff2` (magyar ő/ű mindben). A nagy név 400,
  a menüpontok 700; a fejléc-sorok tehát nehezebbek a névnél. A google/fonts
  csak változó (`[wght]`) TTF-et ad; a `tools/build_fonts.py` ebből rögzíti a
  400/700-as vágást (`fontTools.varLib.instancer`), majd részhalmazt képez
  (ASCII, Latin-1, Latin Extended-A, központozás, €) és woff2-t ír; a
  `fonts/manifest.json` a fájlok méretét és sha256-ját is rögzíti. Újraépítés:
  `/usr/bin/python3.12 tools/build_fonts.py` (a források a `~/.cache/rebi-fonts`
  mappából jönnek).
- **Előnézeti állapot:** minden oldal `<meta name="robots" content="noindex">`-et
  visel, amíg a lap scaffold (elhagyható a launchkor). 960px alatt a fejléc és a
  tartalom helyett egy egyszerű krém figyelmeztetés jelenik meg („A lap egyelőre
  asztali nézetre készült…”), mert a mobil nézet még nem készült el.
- A törzs még üres — a fejléc alatti rész következik.
- Fotók: `data/photos/` (helyi munkapéldány, az eredeti fájlnevekkel; a
  `data/` nincs verziózva és a dev szerver sem szolgálja ki).

## Szerkesztési zár (EDITING)

A repót András, Rebeka és az ügynökök közösen használják, ezért egyszerre csak
egy író szerkessze. Munka előtt `python3 tools/edit_lock.py status` (vagy nézd
meg a gyökérben az `EDITING` fájlt); ha másé a zár, NE szerkessz — jegyezd fel
a kérést és folytasd, amikor felszabadul. Munkához zárd le
(`python3 tools/edit_lock.py acquire <owner> "<task>"`), a végén / a kör végén /
a kanban-kártya lezárásakor engedd el (`release <owner>`). Részletek:
`AGENTS.md`. Az `EDITING` fájl csak szerkesztés közben létezik, és se nem
verziózott, se nem publikált.

## Fájlok

- `index.html`, `styles.css`, `main.js` — a lap, a stílusok és a nyelvváltó.
- `fonts/` — Libre Baskerville (400, 700, 400 dőlt), magyar ő/ű-vel, saját
  hosztinggal; a `tools/build_fonts.py` újraépíti (`/usr/bin/python3.12`,
  fontTools), a `fonts/manifest.json` a fájlok jegyzéke.
- `serve.py` — no-cache fejlesztői szerver (`data/`, `cache/`, `tools/`,
  `scripts/`, rejtett mappák rejtve).
