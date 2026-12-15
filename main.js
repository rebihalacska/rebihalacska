// Pethő Rebeka lap — nyelvváltó, ideiglenes tervezőrács és oldalváltás.
//
// - A nyelvváltó a lap szövegét a helyén cseréli (nincs újratöltés): minden
//   lefordított elem data-en attribútumot visel, a magyar szöveg az elem
//   tartalma. A választás a localStorage-ba és a ?lang= paraméterbe kerül,
//   a fejléc data-lang attribútuma mozgatja a sötét tömböt.
// - A rács külön, törölhető réteg (.temp-grid): 10 sor, hét oszlop (A–G),
//   minden cella 1:1, sakkjelöléssel (A1…G10).
// - Aloldalváltáskor csak a <main> tartalma cserélődik kifelé/beúszó
//   animációval; a fejléc helyben marad, az aktív menüpont stáblapja
//   (aria-current="page") kirajzolva áll.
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
            // A cím legyen önmagát leíró: EN mellett ?lang=en, magyarul tiszta út.
            var url = new URL(window.location.href);
            if (lang === "en") url.searchParams.set("lang", "en");
            else url.searchParams.delete("lang");
            window.history.replaceState({}, "", url.toString());
        }
    }

    function currentLang() {
        return document.documentElement.getAttribute("data-lang") === "en" ? "en" : "hu";
    }

    function urlForLang(pathname) {
        return currentLang() === "en" ? pathname + "?lang=en" : pathname;
    }

    langButtons.forEach(function (btn) {
        btn.addEventListener("click", function () {
            var lang = btn.getAttribute("data-lang");
            if (lang === "hu" || lang === "en") applyLanguage(lang, true);
        });
    });

    applyLanguage(readLang(), false);

    // ── Ideiglenes tervezőrács (minden <main>-ben, váltás után is) ───────
    function buildGrid(grid) {
        var host = grid.parentElement;
        var width = grid.clientWidth;
        if (!width) return;

        // Minden aloldal (és a főoldal) rácsa 10 soros, függőlegesen
        // görgethető: A1…G10, minden cella 1:1 (a cella = az oszlop szélessége).
        var ROWS = 10;
        var cell = width / 7;
        var key = width.toFixed(2) + ":" + ROWS;
        if (grid.dataset.built === key) return;
        grid.dataset.built = key;

        grid.style.setProperty("--tg-cell", cell + "px");
        var rowsCss = "repeat(" + ROWS + ", " + cell + "px)";
        grid.style.gridTemplateRows = rowsCss;
        host.style.minHeight = (ROWS * cell) + "px";
        host.dataset.gridRows = String(ROWS);

        // A rács fölötti tartalom ugyanazt a sorrácsot használja (A1, D1, …).
        var overlay = host.querySelector(".home-content");
        if (overlay) overlay.style.gridTemplateRows = rowsCss;

        var frag = document.createDocumentFragment();
        for (var r = 0; r < ROWS; r++) {
            for (var c = 0; c < 7; c++) {
                var item = document.createElement("div");
                item.className = "tg-cell";
                if (r === ROWS - 1) item.className += " tg-last-row";

                var label = document.createElement("span");
                label.className = "tg-label";
                label.textContent = String.fromCharCode(65 + c) + String(r + 1);

                item.appendChild(label);
                frag.appendChild(item);
            }
        }
        grid.replaceChildren(frag);
    }

    var gridObserver = window.ResizeObserver
        ? new ResizeObserver(function () { scheduleGrids(); })
        : null;
    var observedHosts = new WeakSet();
    var gridTimer = 0;

    function scheduleGrids() {
        if (gridTimer) window.clearTimeout(gridTimer);
        gridTimer = window.setTimeout(function () {
            gridTimer = 0;
            buildAllGrids();
        }, 40);
    }

    function buildAllGrids() {
        document.querySelectorAll("[data-temp-grid]").forEach(function (grid) {
            buildGrid(grid);
            if (gridObserver) {
                var host = grid.parentElement;
                if (host && !observedHosts.has(host)) {
                    observedHosts.add(host);
                    gridObserver.observe(host);
                }
            }
        });
    }

    window.addEventListener("resize", scheduleGrids);
    if (window.matchMedia) {
        var narrowQuery = window.matchMedia("(max-width: 960px)");
        if (narrowQuery.addEventListener) narrowQuery.addEventListener("change", scheduleGrids);
        else if (narrowQuery.addListener) narrowQuery.addListener(scheduleGrids);
    }
    buildAllGrids();

    // ── Oldalváltás: csak a <main> cserélődik, a fejléc helyben marad ─────
    var SLUGS = ["koncertek", "projektek", "felvetelek", "eletrajz", "elerhetoseg"];
    var currentPath = window.location.pathname;
    var swapping = false;

    function slugFromPath(pathname) {
        var match = /^\/([a-z]+)\//.exec(pathname);
        return match && SLUGS.indexOf(match[1]) !== -1 ? match[1] : null;
    }

    // Az aktuális aloldal menüpontja kap aria-current="page"-et: ettől a
    // stáblapja kirajzolva marad, amíg azon az oldalon vagyunk.
    function setActive(pathname) {
        var slug = slugFromPath(pathname);
        document.querySelectorAll(".nav-cell").forEach(function (cell) {
            if (slug && cell.getAttribute("data-nav") === slug) {
                cell.setAttribute("aria-current", "page");
            } else {
                cell.removeAttribute("aria-current");
            }
        });
    }

    function swapContent(url, push) {
        if (swapping || url === currentPath) return;
        var current = document.querySelector("main.page");
        if (!current) { window.location.href = url; return; }

        swapping = true;
        var reduceMotion = window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        var outMs = reduceMotion ? 0 : 190;
        if (!reduceMotion) current.classList.add("is-leaving");

        var request = fetch(url, { headers: { "X-Requested-With": "fetch" } }).then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.text();
        });

        Promise.all([request, new Promise(function (resolve) { setTimeout(resolve, outMs); })])
            .then(function (results) {
                var doc = new DOMParser().parseFromString(results[0], "text/html");
                var next = doc.querySelector("main.page");
                if (!next) throw new Error("no main in response");
                var imported = document.importNode(next, true);

                var curTitle = document.querySelector("title");
                var newTitle = doc.querySelector("title");
                if (curTitle && newTitle) {
                    curTitle.textContent = newTitle.textContent;
                    if (newTitle.hasAttribute("data-en")) {
                        curTitle.setAttribute("data-en", newTitle.getAttribute("data-en"));
                    } else {
                        curTitle.removeAttribute("data-en");
                    }
                    curTitle.removeAttribute("data-hu");
                }

                current.replaceWith(imported);
                currentPath = url;
                if (push) window.history.pushState({}, "", urlForLang(url));
                setActive(url);
                applyLanguage(currentLang(), false);
                buildAllGrids();
                window.scrollTo(0, 0);

                // A fókuszt az új tartalomra tesszük, hogy a képernyőolvasó
                // bejelentse az oldalváltást (és az sr-only h1-et felolvassa).
                if (!imported.hasAttribute("tabindex")) imported.setAttribute("tabindex", "-1");
                try { imported.focus({ preventScroll: true }); } catch (err) { imported.focus(); }

                if (!reduceMotion) {
                    imported.classList.add("is-entering");
                    void imported.offsetWidth;
                    imported.classList.remove("is-entering");
                }
                window.setTimeout(function () { swapping = false; }, reduceMotion ? 0 : 430);
            })
            .catch(function () {
                window.location.href = url;
            });
    }

    document.addEventListener("click", function (event) {
        if (event.defaultPrevented || event.button !== 0 ||
            event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var link = event.target && event.target.closest
            ? event.target.closest(".site-header a.home-btn, .site-header a.nav-cell")
            : null;
        if (!link || (link.target && link.target !== "_self")) return;
        var href = link.getAttribute("href");
        if (!href || href.charAt(0) !== "/") return;
        var target = new URL(href, window.location.href);
        if (target.origin !== window.location.origin) return;
        event.preventDefault();
        swapContent(target.pathname, true);
    });

    window.addEventListener("popstate", function () {
        applyLanguage(readLang(), false);
        swapContent(window.location.pathname, false);
    });

    setActive(window.location.pathname);
})();
