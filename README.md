# rebihalacska

Pethő Rebeka oldala. Statikus HTML/CSS + vanilla JS, építés nélkül.

## Futtatás

```bash
python3 serve.py 8752        # http://0.0.0.0:8752 — a Tailscale IP-n is elérhető
```

## Jelenlegi állapot

- **Fejléc kész** (desktop): 15vh magas krém sáv (`#efe8d8`, a Vass Lilla-oldal
  boxwood földje), alatta vanília lap (`#f4eddf`, a Folk piros–zöld földje);
  minden szöveg és vonal sötét tinta (`#221d15`). Cím és számok nincsenek; a
  vörös kiemelőszín egyelőre félretéve (nincs vörös elem a lapon).
- A fejléc három sávja: bal szélen keskeny **ház** ikon gomb (home, `--rail`
  széles), középen öt **egyenlő** oszlop — Koncertek, Projektek, Felvételek,
  Életrajz, Elérhetőség —, jobb szélén ugyanolyan keskeny, vízszintesen
  kettéosztott **nyelvváltó** (HU fent, EN lent). A két szélső sáv fix
  szélessége a gombok területén kívül foglal helyet.
- Minden felirat (Libre Baskerville SemiBold 600) alatt öt fekete vonal
  húzódik, a gomb teljes szélességében (a választóvonaltól a következőig) a
  gomb aljára tapadva: az ötödik vonal a fejléc alsó vonalára esik. Alapból
  összehúzva; hover/fókusz esetén balról jobbra, fentről lefelé 68 ms-onként
  vízesésként nyílnak ki. Más hover-effekt nincs.
- A nyelvváltóban a kijelölt fél sötét tintán vanília felirat; EN választásakor
  a sötét tömb lecsúszik a lenti félre (420 ms). A lap szövege még csak magyar,
  a váltó egyelőre a kijelölést állítja (`data-lang`, `aria-pressed`).
- A törzs még üres — a fejléc alatti rész következik.
- Fotók: `data/photos/` (helyi munkapéldány, az eredeti fájlnevekkel; a
  `data/` nincs verziózva és a dev szerver sem szolgálja ki).

## Fájlok

- `index.html`, `styles.css`, `main.js` — a lap, a stílusok és a nyelvváltó.
- `fonts/` — Cormorant Garamond (500, 600), Libre Baskerville (400, dőlt),
  Lora (400, 500), mind magyar ő/ű-vel, saját hosztinggal; a
  `tools/build_fonts.py` újraépíti (`/usr/bin/python3.12`, fontTools).
- `serve.py` — no-cache fejlesztői szerver (`data/`, `cache/`, `tools/`,
  `scripts/`, rejtett mappák rejtve).
