# rebihalacska

Pethő Rebeka oldala. Statikus HTML/CSS + vanilla JS, építés nélkül.

## Futtatás

```bash
python3 serve.py 8752        # http://0.0.0.0:8752 — a Tailscale IP-n is elérhető
```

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
- A menüpontok feliratai (Libre Baskerville SemiBold 600) vízszintesen
  középre igazítva, a stáblap fölött nem sokkal (a felirat és a stáblap teteje
  között ~13px). Alapból **nincs** fejléc-alatti vonal; kijelöléskor (hover /
  fókusz) öt fekete vonal fut a gomb bal választóvonalától a jobb széléig, a
  gomb aljára tapadva — az ötödik vonal a stáblap alsó vonala. A vonalak
  balról jobbra, fentről lefelé 68 ms-onként vízesésként nyílnak ki.
- A lap szövege magyar alapnyelvű. A **nyelvváltó újratöltés nélkül cseréli a
  szöveget**: minden lefordított elem `data-en` attribútumot visel, a `main.js`
  a tartalmát a helyén írja át (`HU` ↔ `EN`), a választást a `localStorage`
  (`site-language`) és a `?lang=` URL-paraméter őrzi (a másik lapokon is), a
  fejléc `data-lang` attribútuma mozgatja a sötét tömböt. Egyelőre a menüpontok,
  az oldalcímek és a ház `aria-label`-je van angolul; a többi szöveg fordítása
  később jön (ha nincs `data-en`, marad a magyar).
- **Főoldal** (`/`): a fejléc alatt szintén ott az ideiglenes rács, fölötte két
  elem: balra a `0328.jpg` (red dress, fuvola) álló képe egy keretben, amely
  A1-től C-ig tart az **utolsó előtti sorig** (3 oszlop × sorok-1), `cover`
  vágással, `object-position: 50% 5%`-tel úgy, hogy a kép teljesen kitöltse a
  keretet; jobbra, a maradék 1. sorban (D–G, mivel hét oszlop van) nagy,
  középre igazított **Pethő Rebeka** felirat (Libre Baskerville 600,
  `12cqw`, a cella/sáv szélességéhez igazítva). A kép a `assets/photos/0328.jpg`
  úton van (átmásolva a `data/photos/` munkapéldányból).
- **Aloldalak** (a fejléc öt menüpontja): `/koncertek/`, `/projektek/`,
  `/felvetelek/`, `/eletrajz/`, `/elerhetoseg/` — mindegyik saját `index.html`,
  fölül a közös fejléc, alatta egyelőre egy minimális oldalcím és az ideiglenes
  tervezőrács. A főoldal `/` egyelőre üres.
- **Ideiglenes tervezőrács** (`.temp-grid`, `data-temp-grid`, `aria-hidden`,
  külön réteg, később törölhető): hét oszlop A–G (a fejléc hét cellájával
  egyező szélesség), sorok 1…n; minden cella 1:1 arányú, a cellák közepén
  halvány, nagy betű + szám (a koordináta). A rács a fejléc alól a lap aljáig
  ér; az utolsó sor a maradék helyet kapja és mindig legalább egy cella magas
  (ha kisebb maradna, eggyel kevesebb teljes sor kerül fölé). Méretezés
  `ResizeObserver`-rel, átméretezéskor újraépül.
- A törzs még üres — a fejléc alatti rész következik.
- Fotók: `data/photos/` (helyi munkapéldány, az eredeti fájlnevekkel; a
  `data/` nincs verziózva és a dev szerver sem szolgálja ki).

## Fájlok

- `index.html`, `styles.css`, `main.js` — a lap, a stílusok és a nyelvváltó.
- `fonts/` — Cormorant Garamond (500, 600), Libre Baskerville (400, 600, dőlt),
  Lora (400, 500), mind magyar ő/ű-vel, saját hosztinggal; a
  `tools/build_fonts.py` újraépíti (`/usr/bin/python3.12`, fontTools).
- `serve.py` — no-cache fejlesztői szerver (`data/`, `cache/`, `tools/`,
  `scripts/`, rejtett mappák rejtve).
