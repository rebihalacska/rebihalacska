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
- A lap szövege még csak magyar, a nyelvváltó egyelőre a kijelölést állítja
  (`data-lang`, `aria-pressed`).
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
