// Nyelvváltó és ideiglenes tervezőrács a Pethő Rebeka laphoz.
//
// A nyelvváltó a lap szövegét a helyén cseréli (nincs újratöltés): minden
// lefordított elem data-en attribútumot visel, a magyar szöveg az elem
// tartalma. A választás a localStorage-ba és a ?lang= paraméterbe kerül,
// a fejléc data-lang attribútuma mozgatja a sötét tömböt.
//
// A rács külön, törölhető réteg (.temp-grid): hét oszlop (A–G), sorok 1…n,
// minden cella 1:1, az utolsó sor a maradék helyet kapja és mindig legalább
// egy cella magas.
(function () {
    "use strict";

    var STORAGE_KEY = "site-language";
    var header = document.querySelector(".site-header");
    var langButtons = header
        ? Array.prototype.slice.call(header.querySelectorAll(".lang-btn"))
        : [];

    function readLang() {
        var params = new URLSearchParams(window.location.search);
        var fromUrl = params.get("lang");
        if (fromUrl === "hu" || fromUrl === "en") {
            // A megosztott ?lang= link nyer, és be is írja a tárolt
            // preferenciát, hogy a következő kattintás ne váltson vissza.
            try { window.localStorage.setItem(STORAGE_KEY, fromUrl); } catch (err) { /* ignore */ }
            return fromUrl;
        }
        try {
            var stored = window.localStorage.getItem(STORAGE_KEY);
            if (stored === "hu" || stored === "en") return stored;
        } catch (err) { /* private mode */ }
        return "hu";
    }

    function applyLanguage(lang, persist) {
        var root = document.documentElement;
        root.setAttribute("lang", lang);
        root.setAttribute("data-lang", lang);
        if (header) header.setAttribute("data-lang", lang);

        langButtons.forEach(function (btn) {
            var selected = btn.getAttribute("data-lang") === lang;
            btn.setAttribute("aria-pressed", selected ? "true" : "false");
        });

        document.querySelectorAll("[data-en]").forEach(function (el) {
            if (el.dataset.hu === undefined) el.dataset.hu = el.textContent;
            el.textContent = lang === "en" ? (el.dataset.en || el.dataset.hu) : el.dataset.hu;
        });

        document.querySelectorAll("[data-en-aria-label]").forEach(function (el) {
            if (el.dataset.huAriaLabel === undefined) {
                el.dataset.huAriaLabel = el.getAttribute("aria-label") || "";
            }
            el.setAttribute(
                "aria-label",
                lang === "en"
                    ? (el.dataset.enAriaLabel || el.dataset.huAriaLabel)
                    : el.dataset.huAriaLabel
            );
        });

        document.querySelectorAll("[data-en-alt]").forEach(function (el) {
            if (el.dataset.huAlt === undefined) {
                el.dataset.huAlt = el.getAttribute("alt") || "";
            }
            el.setAttribute(
                "alt",
                lang === "en" ? (el.dataset.enAlt || el.dataset.huAlt) : el.dataset.huAlt
            );
        });

        // Kevert nyelvű oldalnál a még le nem fordított magyar blokkokat
        // data-hu-only jelöléssel látjuk el; EN mellett lang="hu"-t kapnak,
        // hogy a képernyőolvasó és az elválasztás magyarul kezelje őket.
        document.querySelectorAll("[data-hu-only]").forEach(function (el) {
            if (lang === "en") el.setAttribute("lang", "hu");
            else el.removeAttribute("lang");
        });

        if (persist) {
            try { window.localStorage.setItem(STORAGE_KEY, lang); } catch (err) { /* ignore */ }
            var url = new URL(window.location.href);
            url.searchParams.set("lang", lang);
            window.history.replaceState({}, "", url.toString());
        }
    }

    langButtons.forEach(function (btn) {
        btn.addEventListener("click", function () {
            var lang = btn.getAttribute("data-lang");
            if (lang === "hu" || lang === "en") applyLanguage(lang, true);
        });
    });

    applyLanguage(readLang(), false);

    // ── Ideiglenes tervezőrács ───────────────────────────────────────────
    var grids = Array.prototype.slice.call(document.querySelectorAll("[data-temp-grid]"));

    function buildGrid(grid) {
        var host = grid.parentElement;
        var width = grid.clientWidth;
        if (!width) return;

        var cell = width / 7;
        var height = host.clientHeight;
        if (height < cell) {
            host.style.minHeight = cell + "px";
            height = host.clientHeight;
        }

        // Csak addig rakunk teljes cellasort, amíg a maradék legalább egy
        // cella marad; a végét az utolsó, nagyobb sor tölti ki. Pontos
        // többszörösnél (H = n·cella) így is marad utolsó sor: az utolsó sor
        // mindig [cella, 2·cella) közé esik, soha nem nagyobb 2 cellánál.
        var fullRows = Math.max(0, Math.floor(height / cell) - 1);
        while (fullRows > 0 && height - fullRows * cell < cell - 0.01) fullRows--;
        var rows = fullRows + 1;

        var key = width + "x" + height + ":" + rows;
        if (grid.dataset.built === key) return;
        grid.dataset.built = key;

        grid.style.setProperty("--tg-cell", cell + "px");
        var rowsCss = fullRows > 0
            ? "repeat(" + fullRows + ", " + cell + "px) minmax(" + cell + "px, 1fr)"
            : "minmax(" + cell + "px, 1fr)";
        grid.style.gridTemplateRows = rowsCss;
        host.dataset.gridRows = String(rows);

        // A rács fölötti tartalom ugyanazt a sorrácsot használja (A1, D1, …).
        var overlay = host.querySelector(".home-content");
        if (overlay) overlay.style.gridTemplateRows = rowsCss;

        // Az A–C × (sorok−1) keret szögletes (1:1 körüli) esetben szorosabb
        // vágást kap, hogy a fuvola ne lógjon be csonkként.
        var frame = host.querySelector(".hero-frame");
        if (frame) {
            var fr = frame.getBoundingClientRect();
            var ratio = fr.height > 0 ? fr.width / fr.height : 0;
            frame.classList.toggle("is-tight", ratio > 0.85 && ratio < 1.25);
        }

        var frag = document.createDocumentFragment();
        for (var r = 0; r < rows; r++) {
            for (var c = 0; c < 7; c++) {
                var item = document.createElement("div");
                item.className = "tg-cell";
                if (r === rows - 1) item.className += " tg-last-row";

                var letter = document.createElement("span");
                letter.className = "tg-letter";
                letter.textContent = String.fromCharCode(65 + c);

                var num = document.createElement("span");
                num.className = "tg-num";
                num.textContent = String(r + 1);

                item.appendChild(letter);
                item.appendChild(num);
                frag.appendChild(item);
            }
        }
        grid.replaceChildren(frag);
    }

    function buildGrids() {
        grids.forEach(buildGrid);
    }

    if (grids.length) {
        var raf = 0;
        function schedule() {
            if (raf) return;
            raf = window.requestAnimationFrame(function () {
                raf = 0;
                buildGrids();
            });
        }
        window.addEventListener("resize", schedule);
        if (window.ResizeObserver) {
            var observer = new ResizeObserver(schedule);
            grids.forEach(function (grid) { observer.observe(grid.parentElement); });
        }
        buildGrids();
    }
})();
