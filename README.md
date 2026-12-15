# rebihalacska

Pethő Rebeka oldala. Statikus HTML/CSS, építés nélkül.

## Futtatás

```bash
python3 serve.py 8752        # http://0.0.0.0:8752 — a Tailscale IP-n is elérhető
```

## Jelenlegi állapot

- **Fejléc kész** (desktop): 19vh magas krém sáv (`#efe8d8`, a Vass Lilla-oldal
  boxwood földje), alatta vanília lap (`#f4eddf`, a Folk piros–zöld földje);
  sötét tinta `#221d15`, vörös kiemelés `#b00d14` (a `0391.jpg` ruhájából).
  Öt egyenlő oszlop: Koncertek, Projektek, Felvételek, Életrajz, Elérhetőség.
  Kijelöléskor (hover / fókusz) mindegyik oszlopban öt vörös vonal fut végig
  balról jobbra, fentről lefelé 68 ms-onként vízesésként; más hover-effekt
  nincs. A mozgás `prefers-reduced-motion` alatt kikapcsol.
- A törzs még üres — a fejléc alatti rész következik.
- Fotók: `data/photos/` (helyi munkapéldány, az eredeti fájlnevekkel; a
  `data/` nincs verziózva és a dev szerver sem szolgálja ki).

## Fájlok

- `index.html`, `styles.css` — a lap és a stílusok.
- `fonts/` — Cormorant Garamond (500, 600), Libre Baskerville (400, dőlt),
  Lora (400, 500), mind magyar ő/ű-vel, saját hosztinggal; a
  `tools/build_fonts.py` újraépíti (`/usr/bin/python3.12`, fontTools).
- `serve.py` — no-cache fejlesztői szerver (`data/`, `cache/`, `tools/`,
  `scripts/`, rejtett mappák rejtve).
