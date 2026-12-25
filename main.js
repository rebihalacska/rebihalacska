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
    // Betöltéskor a nyelvváltó (HU/EN tömb, felirat-szín) NE animáljon:
    // az első applyLanguage előtt letiltjuk a transitiont, majd egy reflow
    // után levesszük — így az első beállítás ugyanúgy jelenik meg, mint a
    // többi szöveg.
    document.documentElement.classList.add("no-lang-anim");

    // ── Visszaforduló animációk: fék, majd vissza ────────────────────────
    // Ha egy állapotváltás (mobil menü, nyelvváltó, naptár-sorok) egy
    // MÁSIK irányú CSS-transition közben érkezik, az elem nem a teljes,
    // lassú görbével indul újra az aktuális értékről (ettől érződött
    // „laggy”-nak a kattintás): előbb kb. 100 ms alatt lefékezünk egy
    // rövid, gyors ívvel (kicsit továbbviszi a mozgást), majd onnan fut a
    // vissza-animáció a cél felé. Egy elemre egy WAAPI-animáció, két
    // szakasszal; a végén cancel(), így a CSS-célállapot marad.
    var REVERSE_DUR = 420;
    var REVERSE_BRAKE = 0.26;
    var REVERSE_PROPS = { "transform": 1, "opacity": 1, "color": 1, "background-color": 1, "grid-template-rows": 1 };

    function reverseRestValue(prop, cur, target) {
        if (prop !== "transform") return cur;
        var m1 = /^matrix\(([^)]+)\)$/.exec(cur || "");
        var m2 = /^matrix\(([^)]+)\)$/.exec(target || "");
        if (!m1 || !m2) return cur;
        var a = m1[1].split(",").map(Number);
        var b = m2[1].split(",").map(Number);
        if (a.length !== 6 || b.length !== 6 || a.some(isNaN) || b.some(isNaN)) return cur;
        // a fék a pillanatnyi értékről kicsit tovább visz (a mozgás irányába)
        var out = a.slice();
        [0, 3, 4, 5].forEach(function (i) { out[i] = a[i] + (a[i] - b[i]) * 0.08; });
        return "matrix(" + out.map(function (n) { return +n.toFixed(4); }).join(", ") + ")";
    }

    // apply() fut le az állapotváltozással; ha közben (root-on belül, vagy a
    // megadott elemlistán) futó CSS-transition van, az visszafordul fékkel.
    function applyWithReverse(root, apply, els) {
        var running = (document.getAnimations ? document.getAnimations() : []).filter(function (a) {
            var t = a.effect && a.effect.target;
            if (!t || a.playState !== "running" || !a.transitionProperty) return false;
            return els ? els.indexOf(t) !== -1 : (root === t || root.contains(t));
        });
        if (!running.length || prefersReducedMotion() || document.hidden) {
            apply();
            return;
        }
        var items = [];
        running.forEach(function (a) {
            var el = a.effect.target;
            var prop = a.transitionProperty;
            if (!REVERSE_PROPS[prop]) return;
            if (items.some(function (x) { return x.el === el && x.prop === prop; })) return;
            var val = getComputedStyle(el).getPropertyValue(prop);
            if (!val || val === "none") return;
            items.push({ el: el, prop: prop, cur: val });
        });
        if (!items.length) {
            apply();
            return;
        }
        running.forEach(function (a) { try { a.cancel(); } catch (err) { /* ignore */ } });
        items.forEach(function (it) { it.el.style.setProperty("transition-property", "none"); });
        apply();
        items.forEach(function (it) { it.target = getComputedStyle(it.el).getPropertyValue(it.prop); });
        void root.offsetWidth;
        items.forEach(function (it) { it.el.style.removeProperty("transition-property"); });
        items.forEach(function (it) {
            if (!it.target || it.cur === it.target) return;
            var rest = reverseRestValue(it.prop, it.cur, it.target);
            var f0 = { offset: 0 };
            var f1 = { offset: REVERSE_BRAKE };
            var f2 = { offset: 1 };
            f0[it.prop] = it.cur;
            f1[it.prop] = rest;
            f2[it.prop] = it.target;
            f0.easing = "cubic-bezier(0.2, 0.75, 0.25, 1)";   // gyors fék
            f1.easing = "cubic-bezier(0.22, 1, 0.36, 1)";     // innen vissza
            var anim = it.el.animate([f0, f1, f2], { duration: REVERSE_DUR, fill: "both" });
            anim.onfinish = function () { try { anim.cancel(); } catch (err) { /* ignore */ } };
        });
    }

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
        // Nincs mentett választás és nincs ?lang=: a böngésző nyelve dönt.
        // Az első nyelv számít: hu* → magyar, minden más (pl. en-US, de) → angol.
        var pref = (navigator.languages && navigator.languages.length)
            ? navigator.languages[0]
            : (navigator.language || "");
        pref = String(pref || "").toLowerCase();
        if (pref) return pref.indexOf("hu") === 0 ? "hu" : "en";
        return "hu";
    }

    function applyLanguage(lang, persist) {
        if (morphRun) finishMorph();
        var root = document.documentElement;
        root.setAttribute("lang", lang);
        root.setAttribute("data-lang", lang);
        if (header) {
            if (header.getAttribute("data-lang") === lang) {
                // nincs nyelvváltás (pl. lapváltás): NEM nyúlunk a fejlécben
                // futó más animációkhoz (menü sorai) — csak beállítjuk.
                header.setAttribute("data-lang", lang);
            } else {
                // nyelvváltó tömb/feliratok: ha épp mozog (félbeszakított
                // átváltás), fékkel fordul vissza
                applyWithReverse(header, function () {
                    header.setAttribute("data-lang", lang);
                });
            }
        }

        document.querySelectorAll("[data-en]").forEach(function (el) {
            if (el.__lm) return;   // a morph épp animálja: a szöveget ő cseréli
            if (el.dataset.hu === undefined) el.dataset.hu = el.textContent;
            var next = lang === "en" ? (el.dataset.en || el.dataset.hu) : el.dataset.hu;
            if (el.textContent !== next) el.textContent = next;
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

        // iframe-ök title attribútuma (felvételek videói): a látható címmel együtt
        // vált. A data-en-title hiányában a HU marad.
        document.querySelectorAll("[data-en-title]").forEach(function (el) {
            if (el.dataset.huTitle === undefined) {
                el.dataset.huTitle = el.getAttribute("title") || "";
            }
            el.setAttribute(
                "title",
                lang === "en" ? (el.dataset.enTitle || el.dataset.huTitle) : el.dataset.huTitle
            );
        });

        // Kevert nyelvű oldalnál a még le nem fordított magyar blokkokat
        // data-hu-only jelöléssel látjuk el; EN mellett lang="hu"-t kapnak,
        // hogy a képernyőolvasó és az elválasztás magyarul kezelje őket.
        document.querySelectorAll("[data-hu-only]").forEach(function (el) {
            if (lang === "en") el.setAttribute("lang", "hu");
            else el.removeAttribute("lang");
        });

        syncMenuLabel();

        if (persist) {
            try { window.localStorage.setItem(STORAGE_KEY, lang); } catch (err) { /* ignore */ }
            // A cím legyen önmagát leíró: EN mellett ?lang=en, magyarul tiszta út.
            var url = new URL(window.location.href);
            if (lang === "en") url.searchParams.set("lang", "en");
            else url.searchParams.delete("lang");
            window.history.replaceState({}, "", url.toString());
        }
        try {
            window.dispatchEvent(new CustomEvent("site:lang", { detail: { lang: lang } }));
        } catch (err) { /* ignore */ }
    }

    function currentLang() {
        return document.documentElement.getAttribute("data-lang") === "en" ? "en" : "hu";
    }

    function urlForLang(pathname) {
        return currentLang() === "en" ? pathname + "?lang=en" : pathname;
    }

    // ── Nyelvváltás: tinta-ülepedés hullám (morph) ──────────────────────
    // Egyetlen WAAPI-animáció elemenként: a szöveg kiemelkedve kifakul
    // (opacity 0), a láthatatlan ablakban cserélődik, majd alulról
    // beülepedik. Az animáció fill:"both"-tal VÉGIG az opacity-t tartja,
    // ezért nincs olyan képkocka, ahol a régi vagy az új szöveg villanna.
    // Az elemek fentről lefelé 68 ms lépésben követik egymást — ugyanaz a
    // lüktetés, mint a stáblapoké. Nincs DOM-wrapper, nincs osztály; a
    // will-change csak a futás alatt él (inline style).
    var morphRun = null;
    var MORPH_STAGGER = 68;       // elemek közti lépés (ms)
    var MORPH_DUR = 510;          // egy elem teljes hulláma
    var MORPH_HOLD_START = 0.25;  // eddig fut ki (opacity 0)
    var MORPH_HOLD_END = 0.55;    // innen ülepedik be
    var MORPH_SWAP = 0.40;        // a szövegcsere a láthatatlan ablak közepén
    var MORPH_EASE_OUT = "cubic-bezier(0.45, 0, 0.9, 0.55)";
    var MORPH_EASE_IN = "cubic-bezier(0.16, 0.8, 0.24, 1)";
    var MORPH_MAX_DELAY = 12;

    // A morph iránya: asztali gépen a HUrÓL EN-re váltás a nyelvváltó
    // csúszásának irányát követi (a régi szöveg lefelé úszik ki, az új
    // felülről érkezik); az EN→HU és a keskeny nézet marad a régi irány
    // (felfelé ki, alulról be).
    function morphDirY(lang) {
        return (!isNarrow() && lang === "en") ? { out: 0.34, into: -0.42 } : { out: -0.34, into: 0.42 };
    }

    // Csak a látható, levél [data-en] elemek: a rejtett (zárt mobil menü,
    // display:none asztali menü), az off-screen és az sr-only elemeket az
    // applyLanguage azonnal átírja. A naptár vezérlőit a calOnLanguage()
    // újraépíti, azokat nem animáljuk.
    function collectMorphItems(lang) {
        var vw = window.innerWidth, vh = window.innerHeight;
        var out = [];
        Array.prototype.forEach.call(document.querySelectorAll("[data-en]"), function (el) {
            // a naptár vezérlőit (gomb feliratok) a calOnLanguage() morpholja
            // a cellákkal együtt — itt egyiket sem animáljuk, csak a
            // morphSwap-on kívüli elemeket (fejléc, oldalak, lista)
            if (el.closest(".cal-controls")) return;
            if (el.closest(".cal-rows")) return;
            // Nyitott mobil menü: a lap a menü mögött van, a hullámot csak a
            // menü elemei adják (a takart lap-szövegek nem keverednek közé,
            // a sorok a saját sorrendjükben, egyenletes 68 ms-os lépésben
            // követik egymást).
            if (menuOpen) {
                if (!menuPanel || !menuPanel.contains(el)) return;
            }
            if (el.children.length) return;
            var par = el.parentElement;
            if (par && par.closest("[data-en]")) return;
            if (el.classList.contains("sr-only")) return;
            if (el.closest("[inert]")) return;
            if (el.dataset.hu === undefined) el.dataset.hu = el.textContent;
            var next = lang === "en" ? (el.dataset.en || el.dataset.hu) : el.dataset.hu;
            // A data-morph elem akkor is a hullám része, ha a szövege nem
            // változik (pl. Elérhetőség lap: E-mail, e-mail cím, Instagram —
            // HU és EN ugyanaz): így a lap összes szövege együtt morphol.
            if (el.textContent === next && !el.hasAttribute("data-morph")) return;
            var cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility !== "visible") return;
            var r = el.getBoundingClientRect();
            if (r.width < 2 && r.height < 2) return;
            if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return;
            out.push({
                el: el,
                final: next,
                top: r.top,
                left: r.left,
                inlineHost: cs.display === "inline",
                anim: null,
                timer: 0
            });
        });
        out.sort(function (a, b) { return (a.top - b.top) || (a.left - b.left); });
        out.forEach(function (it, i) { it.order = i; });
        return out;
    }

    function finishMorphItem(it) {
        if (it.timer) { window.clearTimeout(it.timer); it.timer = 0; }
        if (it.anim) { try { it.anim.cancel(); } catch (err) { /* ignore */ } it.anim = null; }
        if (it.el && it.el.isConnected) it.el.textContent = it.final;
        if (it.el) it.el.style.willChange = "";
    }

    // Bármelyik folyamat (újabb kattintás, oldalváltás, reduced-motion)
    // átveszi: az épp futó morph azonnal a végállapotára ugrik.
    function finishMorph() {
        if (!morphRun) return;
        var run = morphRun;
        morphRun = null;
        run.items.forEach(function (it) { it.__lm = 0; finishMorphItem(it); });
    }

    function morphSwap(lang, items) {
        // A nem-szöveges részek (lang, aria-pressed, aria-label/alt, menü
        // felirat, localStorage, URL) azonnal váltanak; a [data-en]
        // szövegeket a morph cseréli, ezért azokat most kihagyjuk. A
        // naptár szövegei (idő, hónapnév, nap, gomb felirata) a saját
        // morphText-jükkel animálnak: a calOnLanguage() indítja.
        // a naptárcellák és vezérlők szövegeit (idő, hónapnév, nap, gomb
        // felirata) az applyLanguage NE írja át: ezeket a calOnLanguage()
        // morpholja a saját lépésükkel (különben a morphText már kész
        // szöveget látna és nem animálna).
        var calEls = document.querySelectorAll(".cal-rows [data-en], .cal-controls [data-en]");
        Array.prototype.forEach.call(calEls, function (el) { el.__lm = 1; });
        items.forEach(function (it) { it.el.__lm = 1; });
        applyLanguage(lang, true);
        items.forEach(function (it) { it.el.__lm = 0; });
        Array.prototype.forEach.call(calEls, function (el) { el.__lm = 0; });

        var run = { items: items };
        morphRun = run;

        items.forEach(function (it) {
            var el = it.el;
            var move = !it.inlineHost;
            el.style.willChange = move ? "transform, opacity" : "opacity";
            var dy = morphDirY(lang);
            var kf;
            if (move) {
                kf = [
                    { opacity: 1, transform: "translateY(0)", offset: 0, easing: MORPH_EASE_OUT },
                    { opacity: 0, transform: "translateY(" + dy.out + "em)", offset: MORPH_HOLD_START },
                    { opacity: 0, transform: "translateY(" + dy.into + "em)", offset: MORPH_HOLD_END, easing: MORPH_EASE_IN },
                    { opacity: 1, transform: "translateY(0)", offset: 1 }
                ];
            } else {
                kf = [
                    { opacity: 1, offset: 0, easing: MORPH_EASE_OUT },
                    { opacity: 0, offset: MORPH_HOLD_START },
                    { opacity: 0, offset: MORPH_HOLD_END, easing: MORPH_EASE_IN },
                    { opacity: 1, offset: 1 }
                ];
            }
            var delay = Math.min(it.order, MORPH_MAX_DELAY) * MORPH_STAGGER;
            var anim = el.animate(kf, { duration: MORPH_DUR, delay: delay, fill: "both" });
            it.anim = anim;
            it.timer = window.setTimeout(function () {
                it.timer = 0;
                if (morphRun !== run) return;
                el.textContent = it.final;
            }, delay + Math.round(MORPH_DUR * MORPH_SWAP));
            anim.onfinish = function () {
                if (morphRun !== run) return;
                if (it.timer) {
                    window.clearTimeout(it.timer);
                    it.timer = 0;
                    el.textContent = it.final;
                }
                it.anim = null;
                // A végállapot (= statikus stílus) után levesszük az
                // animációt, hogy ne maradjon kitöltő (fill) animáció a DOM-on.
                try { anim.cancel(); } catch (err) { /* ignore */ }
                el.style.willChange = "";
                if (run.items.every(function (x) { return !x.anim && !x.timer; })) morphRun = null;
            };
        });
        // a naptár gomb-feliratai (a [data-en] cellák a run részei) — a morph
        // indítása után, hogy a calOnLanguage() ne írja felül a futó morphot
        calOnLanguage();
    }

    // Nyelvváltás gomb: morph, ha van látható szöveg és nincs csökkentett
    // mozgás; különben azonnali csere. Gyors ismételt kattintásnál az újabb
    // nyer: a futó morph a végállapotára ugrik, és onnan indul az új.
    function switchLanguage(lang) {
        if (lang !== "hu" && lang !== "en") return;
        if (lang === currentLang() && !morphRun) return;
        if (morphRun) finishMorph();
        var items = (!prefersReducedMotion() && !document.hidden) ? collectMorphItems(lang) : [];
        if (!items.length) {
            applyLanguage(lang, true);
            calOnLanguage();
            return;
        }
        morphSwap(lang, items);
    }

    langButtons.forEach(function (btn) {
        btn.addEventListener("click", function () {
            var lang = btn.getAttribute("data-lang");
            if (lang !== "hu" && lang !== "en") {
                // a desktop egygombos váltó: mindig a másik nyelvre
                lang = currentLang() === "en" ? "hu" : "en";
            }
            switchLanguage(lang);
        });
    });

    applyLanguage(readLang(), false);
    void document.documentElement.offsetWidth;
    document.documentElement.classList.remove("no-lang-anim");

    // ── Mobil menü (≤960px) ──────────────────────────────────────────────
    // A nap gomb jobb fent nyit és zár; a lap a <header>-ben ül, így
    // oldalváltáskor sem épül újra. A ház a bal, a nyelvváltó a jobb
    // felén: utóbbi egyetlen gomb, és mindig a MÁSIK nyelvet mutatja
    // (magyar nézetben EN, angolban HU). A menüpontok a fejléc .nav-cell
    // elemei, ezért az aria-current és az oldalváltás ugyanúgy működik.
    var menuBtn = header ? header.querySelector(".m-sun") : null;
    var menuPanel = header ? header.querySelector(".m-menu") : null;
    var mLangBtn = header ? header.querySelector(".m-lang") : null;
    var menuOpen = false;
    var unlockTimer = 0;

    function syncMenuLabel() {
        if (!menuBtn) return;
        var en = document.documentElement.getAttribute("data-lang") === "en";
        menuBtn.setAttribute(
            "aria-label",
            en ? (menuOpen ? "Close menu" : "Open menu")
               : (menuOpen ? "Menü bezárása" : "Menü megnyitása")
        );
        if (mLangBtn) {
            var target = en ? "hu" : "en";
            var label = target.toUpperCase();
            var aria = en ? "Switch to Hungarian" : "Váltás angolra";
            if (mLangBtn.getAttribute("data-lang") !== target) mLangBtn.setAttribute("data-lang", target);
            if (mLangBtn.getAttribute("aria-pressed") !== "false") mLangBtn.setAttribute("aria-pressed", "false");
            if (mLangBtn.textContent !== label) mLangBtn.textContent = label;
            if (mLangBtn.getAttribute("aria-label") !== aria) mLangBtn.setAttribute("aria-label", aria);
        }
    }

    function menuFocusables() {
        var list = [];
        if (menuBtn) list.push(menuBtn);
        if (menuPanel) {
            Array.prototype.forEach.call(
                menuPanel.querySelectorAll("a[href], button:not([disabled])"),
                function (el) { list.push(el); }
            );
        }
        return list;
    }

    // A menü magassága az iOS látható nézetéhez (visualViewport) igazodik:
    // Safari alsó sávja / nagyítás / beágyazott böngésző esetén a 100svh nem
    // mindig a ténylegesen látható magasság, és az utolsó sor (Elérhetőség)
    // a sáv mögé csúszhat. Nyitáskor és méretváltozáskor pixelben állítjuk.
    function syncMenuHeight() {
        if (!menuPanel) return;
        var vv = window.visualViewport;
        var h = (vv && vv.height) ? vv.height : window.innerHeight;
        if (h > 0) menuPanel.style.height = Math.round(h) + "px";
    }

    function setMenu(open) {
        if (!header || !menuBtn || !menuPanel) return;
        menuOpen = !!open;
        applyWithReverse(header, function () {
            header.setAttribute("data-menu", menuOpen ? "open" : "closed");
        });
        menuBtn.setAttribute("aria-expanded", menuOpen ? "true" : "false");
        if (menuOpen) menuPanel.removeAttribute("inert");
        else menuPanel.setAttribute("inert", "");
        if (menuOpen) syncMenuHeight();
        // A menü kinyitásakor a többi oldal fejléce + váza a háttérben töltődik.
        if (menuOpen) prefetchOtherPages();
        // A görgetést a záró animáció végéig (880 ms) lezárva tartjuk:
        // korábban a feloldás a zárás közben a háttérlap újrarajzolását
        // okozhatta. Újranyitáskor a várakozó feloldást töröljük.
        if (menuOpen) {
            if (unlockTimer) { window.clearTimeout(unlockTimer); unlockTimer = 0; }
            document.documentElement.classList.add("m-menu-open");
        } else {
            if (unlockTimer) window.clearTimeout(unlockTimer);
            if (prefersReducedMotion()) {
                document.documentElement.classList.remove("m-menu-open");
                unlockTimer = 0;
            } else {
                unlockTimer = window.setTimeout(function () {
                    unlockTimer = 0;
                    document.documentElement.classList.remove("m-menu-open");
                }, 900);
            }
        }
        syncMenuLabel();
        // Nyitáskor az aktuális oldal stáblapja balról jobbra, fentről lefelé
        // fut ki (ha van ilyen sor: aloldalon állunk); a főoldalon nincs.
        if (menuOpen) replayActiveStaff();
    }

    function prefersReducedMotion() {
        return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }

    // Nyitott sor: csak akkor gördítünk, ha a kinyílt panel nem férne ki a
    // látható nézetbe. A nézetmagasság a visualViewport-ból jön (iOS-en a
    // dinamikus címsáv miatt az innerHeight téves lehet). Ha kifér, nem
    // nyúlunk hozzá. Ha nem fér ki: egyetlen, a koppintáskor (a panel
    // nyitásakor) induló 620 ms-os görbe, cubic-bezier(0.22, 0.61, 0.36, 1).
    // A cél minden frame-ben a *végleges* elrendezésből számolódik: a fölötte
    // még csukódó régi panel (340 ms) magassága el fog tűnni a sor alól, a
    // nyíló panel (620 ms) tartalmi magasságának hiányzó része pedig még
    // hozzáadódik a dokumentumhoz. Ezeket a folyamatban lévő panelekkel
    // korrigálva mérünk, így a csukódó panel nem tudja elcsúsztatni a
    // landolást, és az utolsó frame is a beállt layoutra áll (nincs második
    // görgetés). Felhasználói érintés/görgetés megszakítja. Csökkentett
    // mozgásnál azonnal.
    var ROW_SCROLL_DUR = 620;
    var ROW_SCROLL_EASE = [0.22, 0.61, 0.36, 1];
    var rowScrollCancel = null;

    function stopOpenedRowScroll() {
        if (rowScrollCancel) rowScrollCancel();
    }

    // A sor végleges dokumentum-beli teteje és a végleges dokumentummagasság
    // a még futó panel-transition-ök várható hatásával korrigálva, plusz hogy
    // van-e még mozgásban lévő panel (pending). Csukódó panel: a jelenlegi
    // látható magassága tűnik el; nyíló panel: a tartalmi magassága
    // (scrollHeight) és a jelenlegi magassága közti különbség jön még hozzá.
    function openedRowSettledMetrics(el, panel) {
        var vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
        var sy = window.pageYOffset || 0;
        var r = el.getBoundingClientRect();
        var elTop = sy + r.top;
        var top = elTop;
        var docH = document.documentElement.scrollHeight;
        var scope = (el.closest && el.closest(".k-list, .m-proj-grid")) || document;
        var panels = scope.querySelectorAll(".k-panel, .m-proj-panel");
        var pending = false;
        for (var i = 0; i < panels.length; i++) {
            var p = panels[i];
            var item = p.parentElement;
            if (!item) continue;
            var pr = p.getBoundingClientRect();
            var ph = pr.height;
            var open = item.classList.contains("is-open");
            var inner = p.firstElementChild;
            var full = inner ? inner.scrollHeight : ph;
            if (!open) {
                if (ph > 0.5) {
                    pending = true;
                    docH -= ph;
                    if (sy + pr.top < elTop) top -= ph;
                }
            } else {
                var grow = full - ph;
                if (Math.abs(grow) > 0.5) {
                    pending = true;
                    docH += grow;
                    if (p !== panel && sy + pr.top < elTop) top += grow;
                }
            }
        }
        var panelH = (panel && panel.firstElementChild) ? panel.firstElementChild.scrollHeight : 0;
        return { vh: vh, sy: sy, top: top, rowH: r.height, panelH: panelH, docH: docH, pending: pending };
    }

    function rowScrollTarget(m) {
        var maxScroll = m.docH - m.vh;
        if (maxScroll < 0) maxScroll = 0;
        var t = m.top - 68;
        if (t < 0) t = 0;
        if (t > maxScroll) t = maxScroll;
        return t;
    }

    function scrollOpenedRowIntoPlace(el, panel) {
        if (!el) return;
        var reduced = prefersReducedMotion();
        if (reduced && panel) {
            // Csökkentett mozgás: a panel azonnal nyílik (a CSS
            // prefers-reduced-motion szabálya a nyitott .is-open váltó
            // specificitásával szemben alulmarad, ezért itt inline kapjuk
            // le a transitiont), így a dokumentum már a teljes panelmagasság-
            // gal görgethető, és az azonnali ugrás nem csúszik el a
            // pillanatnyi maximumig.
            panel.style.transition = "none";
            void document.documentElement.scrollHeight;
        }
        var m = openedRowSettledMetrics(el, panel);
        var viewTop = m.top - m.sy;
        if (viewTop >= 0 && viewTop + m.rowH + m.panelH <= m.vh) {
            if (reduced && panel) panel.style.transition = "";
            return;
        }
        var start = m.sy;
        var target = rowScrollTarget(m);
        stopOpenedRowScroll();
        if (reduced) {
            window.scrollTo(0, target);
            if (panel) panel.style.transition = "";
            return;
        }
        var raf = 0;
        var ended = false;
        var onUser = function () { cancel(); };
        var cleanup = function () {
            window.removeEventListener("touchstart", onUser, true);
            window.removeEventListener("wheel", onUser, true);
            window.removeEventListener("pointerdown", onUser, true);
            if (rowScrollCancel === cancel) rowScrollCancel = null;
        };
        var cancel = function () {
            if (ended) return;
            ended = true;
            if (raf) window.cancelAnimationFrame(raf);
            raf = 0;
            cleanup();
        };
        rowScrollCancel = cancel;
        window.addEventListener("touchstart", onUser, { passive: true, capture: true });
        window.addEventListener("wheel", onUser, { passive: true, capture: true });
        window.addEventListener("pointerdown", onUser, { passive: true, capture: true });
        var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
        var settleFrames = 0;
        var step = function (now) {
            if (ended) return;
            // Ha a sor közben kikerült a DOM-ból (lista újraépül), nem
            // görgetünk tovább a leválasztott elem alapján.
            if (!el.isConnected) { cancel(); return; }
            var p = (now - t0) / ROW_SCROLL_DUR;
            if (p < 0) p = 0;
            var cur = openedRowSettledMetrics(el, panel);
            var tgt = rowScrollTarget(cur);
            if (p < 1) {
                var e = splitBezier(p, ROW_SCROLL_EASE[0], ROW_SCROLL_EASE[1], ROW_SCROLL_EASE[2], ROW_SCROLL_EASE[3]);
                window.scrollTo(0, start + (tgt - start) * e);
                raf = window.requestAnimationFrame(step);
                return;
            }
            window.scrollTo(0, tgt);
            settleFrames += 1;
            if (cur.pending && settleFrames < 30) {
                raf = window.requestAnimationFrame(step);
            } else {
                raf = 0;
                ended = true;
                cleanup();
            }
        };
        raf = window.requestAnimationFrame(step);
    }

    // Az aria-current sor stáblapjának újrajátszása nyitáskor: a .is-replay
    // kulcskocka-animáció 0-ról indítja a vonalakat; az utolsó vonal
    // animationendjén azonnal lekerül (nem marad „finished, filling”
    // animáció a végén), és az aria-current szabály tartja kirajzolva.
    var replayTimer = 0;
    var replayEndHandler = null;

    function clearReplayListener() {
        if (!replayEndHandler || !menuPanel) return;
        Array.prototype.forEach.call(menuPanel.querySelectorAll(".nav-staff i"), function (i) {
            i.removeEventListener("animationend", replayEndHandler);
        });
        replayEndHandler = null;
    }

    function replayActiveStaff() {
        window.clearTimeout(replayTimer);
        if (!menuPanel) return;
        clearReplayListener();
        Array.prototype.forEach.call(menuPanel.querySelectorAll(".m-row.is-replay, .m-row.is-unarming"), function (r) {
            r.classList.remove("is-replay", "is-unarming");
        });
        var row = menuPanel.querySelector(".m-row[aria-current]");
        if (!row || prefersReducedMotion()) return;
        // Csak akkor kell kényszerített reflow az újraindításhoz, ha a
        // soron tényleg ott volt az is-replay (különben a class levétele
        // és felvétele közt nincs minek leülnie — a reflow fölösleges
        // layout-flush lenne épp a nyitó animáció elején).
        if (row.classList.contains("is-replay")) void row.offsetWidth;
        row.classList.add("is-replay");
        var last = row.querySelector(".nav-staff i:last-child");
        replayEndHandler = function (e) {
            if (e && e.animationName && e.animationName !== "m-staff-draw") return;
            clearReplayListener();
            window.clearTimeout(replayTimer);
            row.classList.remove("is-replay");
        };
        if (last) last.addEventListener("animationend", replayEndHandler);
        // Biztonsági időzítő, ha az animationend elmaradna.
        replayTimer = window.setTimeout(function () {
            clearReplayListener();
            row.classList.remove("is-replay");
        }, 1600);
    }

    if (menuBtn && menuPanel) {
        syncMenuLabel();
        setMenu(false);
        window.addEventListener("resize", function () {
            if (menuOpen) syncMenuHeight();
        });
        if (window.visualViewport) {
            window.visualViewport.addEventListener("resize", function () {
                if (menuOpen) syncMenuHeight();
            });
        }

        // ── Menüpont kiválasztása: a kijelölés és a kijelölés megszűnése
        // egy animációban, de a kimenet (OUT_LEAD = 160 ms) ELŐBB indul,
        // mint a bemenet: a régi aktív sor stáblapja rögtön visszahúzódik,
        // 160 ms múlva indul a kattintott sor kifutása és az oldalváltás.
        // Amikor a kifutás véget ér (OUT_LEAD + 752 ms), a kiválasztott
        // stáblapja is visszahúzódik, és a menü záródni kezd.
        // Egy fázis: 4×68 ms lépés + 560 ms vonal = 752 ms
        // (CSS: --st-dur a .is-seq-en). A ház azonnal zár.
        var busyRow = null;
        var seqTimer = 0;
        var seqTimer2 = 0;
        var SEQ_PHASE = 752;   // a kifutó kaszkád teljes hossza (4×68 + 560)
        // Egy vonal kifutása 560 ms; a visszahúzódást ennyi után indítjuk:
        // ekkor az első vonal ér a végére, a többi még fut — a kimenet és a
        // bemenet ÁTFED (a kifutó kaszkád 832 ms-ig tart, a kimenet már
        // 560-nál indul).
        var HANDOVER = 560;
        // A kimenet és a bemenet közti idő: 0 = együtt indulnak; >0 a
        // kimenet indul előbb; <0 a bemenet indul előbb (pl. -40).
        var OUT_LEAD = 0;
        var SEQ_TAIL = 980;   // a zárás (880 ms) után vesszük le az osztályokat

        function cancelBusy() {
            window.clearTimeout(seqTimer);
            window.clearTimeout(seqTimer2);
            if (busyRow) busyRow.classList.remove("is-arming", "is-replay", "is-seq", "is-out");
            busyRow = null;
        }

        // A sor stáblapjának visszahúzódása. Ha a sor épp animációban van
        // (is-replay / is-arming / is-out — pl. a nyitáskori replay még
        // fut), a CSS transition nem indulna el (animáció alatt a Chromium
        // nem indít transitiont), ezért WAAPI-val animáljuk a vonalakat a
        // pillanatnyi értékükről 0-ra, ugyanazzal a lépéssel és ívvel.
        // A kulcskockák scaleX(szám) → scaleX(0) alakúak (nem matrix():
        // a szinguláris matrix végérték miatt discrete lenne).
        // onEnd: az utolsó vonal animationendjén azonnal levesszük az
        // osztályt; különben a zárás végéig (keepFor) marad.
        function rowRetract(row, keepFor, onEnd) {
            var midFlight = row.classList.contains("is-replay") ||
                            row.classList.contains("is-arming") ||
                            row.classList.contains("is-out");
            var cleared = false;
            var clear = function () {
                if (cleared) return;
                cleared = true;
                row.classList.remove("is-unarming", "is-unwind", "is-seq", "is-arming", "is-replay", "is-out");
            };
            if (midFlight) {
                clearReplayListener();
                var lines = row.querySelectorAll(".nav-staff i");
                var staffW = row.querySelector(".nav-staff") ? row.querySelector(".nav-staff").clientWidth : row.clientWidth;
                var starts = [];   // előbb mind az öt olvasás, csak utána írás
                Array.prototype.forEach.call(lines, function (el) {
                    var cur = getComputedStyle(el).transform;
                    var a = 1;
                    if (cur && cur !== "none") {
                        try { a = new DOMMatrixReadOnly(cur).a; } catch (err) { a = 1; }
                    }
                    starts.push(Math.max(0, Math.min(1, a)));
                });
                // A vonal a bal horgonnyal jelenleg [0, a·W]; úgy húzódik
                // jobbra el (nem balra vissza), hogy a bal vége W-ig fut és
                // a szélesség 0-ra csökken: translateX(0→W) + scaleX(a→0).
                // A start pontosan a mostani geometria (nincs ugrás), a
                // vég pont a jobb szélen álló 0 szélességű vonal.
                var anims = [];
                Array.prototype.forEach.call(lines, function (el, i) {
                    try {
                        anims.push(el.animate(
                            [{ transform: "translateX(0px) scaleX(" + starts[i].toFixed(4) + ")" },
                             { transform: "translateX(" + staffW + "px) scaleX(0)" }],
                            { duration: 560, delay: i * 68, easing: "cubic-bezier(0.16, 0.66, 0.24, 1)", fill: "both" }
                        ));
                    } catch (err) { /* ignore */ }
                });
                row.classList.add("is-seq", "is-unwind");   // transition: none
                row.classList.remove("is-arming", "is-replay", "is-out");
                if (row._clearTimer) window.clearTimeout(row._clearTimer);
                row._clearTimer = window.setTimeout(function () {
                    row._clearTimer = 0;
                    Array.prototype.forEach.call(anims, function (a) { try { a.cancel(); } catch (err) {} });
                    clear();
                }, keepFor);
                return;
            }
            row.classList.add("is-seq");
            row.classList.remove("is-arming", "is-replay", "is-out");
            row.classList.add("is-unarming");
            var last = row.querySelector(".nav-staff i:last-child");
            if (onEnd && last) {
                var onAnimEnd = function (e) {
                    if (e && e.animationName && e.animationName !== "m-staff-retract") return;
                    last.removeEventListener("animationend", onAnimEnd);
                    // Ha a swap még nem vette le az aria-current-et (lassú
                    // háló), marad a biztonsági időzítő — különben a sor
                    // egy pillanatra újra kirajzolva állna.
                    if (!row.hasAttribute("aria-current")) clear();
                };
                last.addEventListener("animationend", onAnimEnd);
            }
            window.setTimeout(clear, keepFor);
        }

        // A kiválasztott sor stáblapjának visszahúzódása a kifutás alatt
        // (handover). Minden vonal PONTOSAN akkor indul vissza (jobbra,
        // jobb horgonnyal), amikor a saját kifutása befejeződött
        // (68*i + 560 ms): a horgonyváltás pillanatában az érték épp 1,
        // így nincs ugrás, és a vonalak fentről lefelé vízesésben húzódnak
        // vissza, míg a kaszkád alsóbb vonalai még kifelé futnak.
        function rowOut(row, keepFor) {
            var lines = row.querySelectorAll(".nav-staff i");
            var anims = [];
            var timers = [];
            Array.prototype.forEach.call(lines, function (el, i) {
                timers.push(window.setTimeout(function () {
                    el.style.transformOrigin = "right center";
                    try {
                        anims.push(el.animate(
                            [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
                            { duration: 560, easing: "cubic-bezier(0.16, 0.66, 0.24, 1)", fill: "both" }
                        ));
                    } catch (err) { /* ignore */ }
                }, i * 68));
            });
            row.classList.add("is-out");   // jelölő (nincs hozzá CSS transform)
            if (row._clearTimer) window.clearTimeout(row._clearTimer);
            row._clearTimer = window.setTimeout(function () {
                row._clearTimer = 0;
                Array.prototype.forEach.call(timers, function (t) { window.clearTimeout(t); });
                Array.prototype.forEach.call(anims, function (a) { try { a.cancel(); } catch (err) {} });
                Array.prototype.forEach.call(lines, function (el) { el.style.transformOrigin = ""; });
                row.classList.remove("is-arming", "is-out", "is-seq");
            }, keepFor);
        }

        function startArm(row, url) {
            cancelBusy();
            busyRow = row;
            var swapP = url ? swapContent(url, true) : null;

            var tOut = Math.max(0, OUT_LEAD);
            var tIn = Math.max(0, -OUT_LEAD);
            var old = menuPanel.querySelector(".m-row[aria-current]");

            // A régi kijelölés eltűnése (tOut késleltetéssel vagy azonnal).
            // Az osztálya a zárás végéig rajta marad, vagy az
            // animationendjén lekerül, ha az aria-current már továbbállt.
            var startOld = function () {
                window.clearTimeout(replayTimer);
                rowRetract(old, tOut + SEQ_PHASE + 1050, true);
            };
            if (old && old !== row) {
                if (tOut === 0) startOld();
                else seqTimer2 = window.setTimeout(startOld, tOut);
            }

            // A bejövetel (a kattintott sor kifutása), tIn késleltetéssel.
            seqTimer = window.setTimeout(function () {
                row.classList.add("is-seq", "is-arming");
                seqTimer = window.setTimeout(function () {
                    busyRow = null;
                    // a kiválasztott sor most kapja meg az aria-current-et
                    // (a swapContent setActive()-je kihagyja a folyamatban
                    // lévő sort, hogy ne indítsa újra a vonal-animációt)
                    row.setAttribute("aria-current", "page");
                    // Csak akkor zárunk, ha az új lap már a DOM-ban van
                    // (előtöltés miatt általában igen; lassú hálón legfeljebb
                    // 1 s-et várunk), így a panel mindig az új tartalmat
                    // takarja le, nem a régit.
                    afterSwapReady(swapP, function () {
                        // a kiválasztott stáblapja visszahúzódik (handover):
                        // az első vonal már azelőtt indul, hogy a kaszkád véget
                        // érne; a menü is most záródni kezd
                        rowOut(row, SEQ_TAIL);
                        setMenu(false);
                    });
                }, HANDOVER);
            }, tIn);
        }

        // Az aktuális oldal saját sorát újra kiválasztva: NINCS bejövetel,
        // csak a kijelölés megszűnése (a stáblap visszahúzódik) — és a menü
        // azonnal záródni kezd.
        function startSame(row) {
            cancelBusy();
            window.clearTimeout(replayTimer);
            rowRetract(row, SEQ_TAIL);
            setMenu(false);
        }

        // Bezárás a menü gombjával vagy Esc-cel: az aktuális oldal stáblapja
        // is visszahúzódik, amíg a menü kicsúszik (ha épp nem fut rajta
        // animáció).
        function deselectActive() {
            if (prefersReducedMotion()) return;
            var cur = menuPanel.querySelector(".m-row[aria-current]");
            if (!cur) return;
            if (cur.classList.contains("is-unarming") || cur.classList.contains("is-arming") ||
                cur.classList.contains("is-out")) return;
            window.clearTimeout(replayTimer);
            rowRetract(cur, SEQ_TAIL);
        }

        menuBtn.addEventListener("click", function () {
            cancelBusy();
            var next = !menuOpen;
            if (!next) deselectActive();
            setMenu(next);
            if (next) {
                // A fókuszt a lapra tesszük (a keretre nem rajzolunk), hogy a
                // képernyőolvasó bemondja a dialógust; a Tab a gombokra lép.
                try { menuPanel.focus({ preventScroll: true }); } catch (err) { menuPanel.focus(); }
            }
        });

        // A menü minden gombja ugyanazzal a kifelé vízeséssel zárja a lapot.
        // A menüpontoknál (ha még nincs kirajzolt stáblapjuk) előbb a
        // stáblap fut ki; a ház és a nyelvváltó azonnal zár. Az oldalváltást
        // a document szintű delegálás végzi, a nyelvet a .lang-btn kezelője.
        menuPanel.addEventListener("click", function (event) {
            if (event.defaultPrevented || event.button !== 0 ||
                event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

            var target = event.target && event.target.closest ? event.target : null;
            if (!target) return;

            // Amíg a kiválasztás üteme fut, más gombra kattintás nem indít
            // új folyamatot.
            if (busyRow) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }

            var row = target.closest("a.m-row[href]");
            var adminRow = row && row.getAttribute("data-nav") === "admin";
            if (row && !adminRow && menuOpen && !prefersReducedMotion()) {
                if (row.hasAttribute("aria-current")) {
                    // Az aktuális oldal újra kiválasztva: a stáblap újrafut,
                    // aztán a lap zárul (az URL nem változik).
                    event.preventDefault();
                    event.stopPropagation();
                    startSame(row);
                    return;
                }
                var href = row.getAttribute("href");
                if (href && href.charAt(0) === "/") {
                    var url = new URL(href, window.location.href);
                    if (url.origin === window.location.origin) {
                        event.preventDefault();
                        event.stopPropagation();
                        startArm(row, url.pathname);
                        return;
                    }
                }
            }

            // A ház azonnal zár — de az aktuális oldal stáblapja is
            // visszahúzódik közben (a swap majd leveszi az aria-current-et,
            // az animáció ettől még fut). A nyelvváltó NEM zár: átváltja a
            // nyelvet, a lap nyitva marad.
            var hit = target.closest("a[href]");
            if (hit) {
                if (!hit.closest(".m-row")) deselectActive();
                // A ház linket itt kezeljük közvetlenül, nem a document
                // delegálásra hagyva: a setMenu(false) azonnal inertté teszi
                // a panelt, és az iOS Safari ilyenkor nem feltétlenül
                // futtatja a document click-kezelőjét → teljes lapújratöltés
                // lett volna, záró animáció nélkül.
                if (hit.classList.contains("m-home") && !document.querySelector("main.page-admin")) {
                    event.preventDefault();
                    event.stopPropagation();
                    var here = window.location.pathname;
                    if (here === "/" || here === "/index.html") {
                        // we are already on home: just close with the exit
                        // waterfall instead of an instant hide
                        deselectActive();
                        setMenu(false);
                        return;
                    }
                    deselectActive();
                    var homeP = swapContent("/", true);
                    afterSwapReady(homeP, function () { setMenu(false); });
                    return;
                }
                setMenu(false);
            }
        });

        document.addEventListener("keydown", function (event) {
            if (!menuOpen) return;
            if (event.key === "Escape") {
                event.preventDefault();
                cancelBusy();
                deselectActive();
                setMenu(false);
                if (menuBtn) menuBtn.focus();
                return;
            }
            if (event.key !== "Tab") return;
            var items = menuFocusables();
            if (!items.length) return;
            var idx = items.indexOf(document.activeElement);
            var next;
            if (event.shiftKey) next = idx <= 0 ? items[items.length - 1] : items[idx - 1];
            else next = (idx === -1 || idx === items.length - 1) ? items[0] : items[idx + 1];
            event.preventDefault();
            next.focus();
        });

        // Széles nézetre váltva (forgatás, ablak szélesítés) a menü bezárul,
        // hogy a keskeny nézetbe visszatérve ne nyitva várja a látogatót.
        if (window.matchMedia) {
            var wideQuery = window.matchMedia("(min-width: 961px)");
            var onWide = function (mq) { if (mq.matches) setMenu(false); };
            if (wideQuery.addEventListener) wideQuery.addEventListener("change", onWide);
            else if (wideQuery.addListener) wideQuery.addListener(onWide);
        }
    }

    // ── Keskeny (≤960px) lap rács: 4 oszlopos cellák, a lap
    //    szélességéhez mérve. A cellák .m-page-grid belsejében vannak,
    //    statikusak (A1…D5), itt csak a magasságukhoz igazítunk semmit:
    //    az aspect-ratio 1:1 a CSS-ben van. ──────────────────────────────
    function buildMobileGrid(host) {
        var grid = host.querySelector(".m-page-grid");
        if (!grid) return;
        var width = grid.clientWidth;
        if (!width) return;
        var cells = grid.querySelectorAll(".m-cell");
        var labels = grid.querySelectorAll(".m-cell:not(.m-title):not(.m-intro)");
        var cols = 4;
        // A főoldalon a gyorsgombok mellett a legalsó sorban csak 2 cella van
        // (C5,D5); a --head lapokon a teljes 4 cellás alsó sor.
        var isHomeQuick = !!grid.querySelector(".m-quick");
        var tail = isHomeQuick ? 2 : cols;
        for (var i = 0; i < labels.length; i++) {
            var lastRow = i >= labels.length - tail;
            labels[i].classList.toggle("m-last-row", lastRow);
        }
        // A cellák ALLEK, nem négyzetesek: a szélesség (a lap negyede)
        // 1.25-szerese a magasság (390-en 97.5 × 121.9) — ez az a
        // arány, ami a keskeny nézetben jól néz ki. A --m-cell-h a
        // .m-page-re kerül (a kép fade-je is ebből számol).
        var cellW = width / cols;
        grid.style.setProperty("--m-cell-h", (cellW * 1.25).toFixed(2) + "px");
        var mpage = host.querySelector(".m-page");
        if (mpage) mpage.style.setProperty("--m-cell-h", (cellW * 1.25).toFixed(2) + "px");
    }

    // ── Ideiglenes tervezőrács (minden <main>-ben, váltás után is) ───────
    function buildGrid(grid) {
        var host = grid.parentElement;

        // Keskeny nézet: a 4 oszlopos mobil rács (a .m-page-grid) az
        // elsődleges; a temp-grid rejtve (clientWidth 0) — ezért a
        // keskeny ág a szélesség-ellenőrzés ELŐTT fut.
        if (window.matchMedia && window.matchMedia("(max-width: 960px)").matches) {
            buildMobileGrid(host);
            return;
        }

        var width = grid.clientWidth;
        // A főoldalon a .temp-grid mostantól display:none (nincs látható rács),
        // így a saját clientWidth-je 0 — a sorrácsot és a main minHeight-jét
        // viszont a .home-content overlayhez továbbra is meg kell adni, ezért
        // a host (<main.page.home>) szélességéből számolunk.
        if (!width && host.classList.contains("home")) width = host.clientWidth;
        if (!width) return;

        // Minden aloldal (és a főoldal) rácsa: hét oszlop (A–G).
        // A főoldal 1:1 cellás rácsa 4 soros (A1–G4): a hero 1–4. sorig tart,
        // az A5–G10 sorok elavultak voltak (üres rács a hajtás alatt) — ki.
        // A többi aloldal a naptár cellaméretét veszi át (a sor magassága = a
        // fejléc cellájának magassága), 20 sorral, görgethetően.
        var isHome = host.classList.contains("home");
        var cell = width / 7;
        var ROWS, rowH;
        if (isHome) {
            ROWS = 4;
            rowH = cell;
        } else {
            ROWS = 20;
            var head = document.querySelector(".site-header");
            rowH = head ? head.offsetHeight : 108;
        }
        var key = width.toFixed(2) + ":" + ROWS + ":" + rowH.toFixed(2);
        if (grid.dataset.built === key) return;
        grid.dataset.built = key;

        grid.style.setProperty("--tg-cell", cell + "px");
        if (isHome) grid.style.removeProperty("--tg-label-base");
        else grid.style.setProperty("--tg-label-base", rowH + "px");
        var rowsCss = "repeat(" + ROWS + ", " + rowH + "px)";
        grid.style.gridTemplateRows = rowsCss;
        host.style.minHeight = (ROWS * rowH) + "px";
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
            calOnResize();
        }, 40);
    }

    function buildAllGrids() {
        // Asztali projektek-sávok: a rácssor magassága a /felvetelek/ grid
        // sormagassága (= a fejléc mért offsetHeight-e, a .temp-grid is ebből
        // épül); a --p-row-h-t a .p-page kapja meg.
        var headEl = document.querySelector(".site-header");
        // A fejléc magassága (--header-h) a 12vh miatt tört px lehet (pl.
        // 1080px magasságnál 129,6px): a fejléc-box tört éle 1 px-es
        // elcsúszást ad a sorrácshoz (a .temp-grid 130px-es soraihoz képest).
        // Ezért a mérhető, egész px-es offsetHeight-ot írjuk vissza a
        // változóba: a fejléc, a sor- és oszloprács, a .page min-height és a
        // split-gomb geometriája ugyanabból az egész px-ből számol.
        // Előbb töröljük az esetleges előző inline értéket, hogy a mérés a
        // CSS-ből (12vh) induljon — különben átméretezésnél a régi px ragadna.
        document.documentElement.style.removeProperty("--header-h");
        var pRowH = headEl ? headEl.offsetHeight : 0;
        var narrowNow = !!(window.matchMedia && window.matchMedia("(max-width: 960px)").matches);
        if (pRowH > 0 && !narrowNow) {
            document.documentElement.style.setProperty("--header-h", pRowH + "px");
        }
        if (pRowH > 0) {
            document.querySelectorAll(".p-page").forEach(function (pp) {
                pp.style.setProperty("--p-row-h", pRowH + "px");
            });
            // Elérhetőség asztali rács: ugyanaz a sormagasság, mint a
            // .temp-grid cellasora (a fejléc mért, egész px-e) — így a
            // gombok alja pontosan a vonalra ül (a --header-h 12vh-je
            // tört px lehet, az 1 px-cel elcsúsztatná a sort).
            document.querySelectorAll(".page-elerhetoseg .c-page").forEach(function (cp) {
                cp.style.setProperty("--c-row-h", pRowH + "px");
            });
            // Felvételek asztali sávjai: ugyanaz a sormagasság, mint a
            // .temp-grid cellasora (a fejléc mért, egész px-e).
            document.querySelectorAll(".page-felvetelek .r-page").forEach(function (rp) {
                rp.style.setProperty("--r-row-h", pRowH + "px");
            });
            // Életrajz asztali bandjei: ugyanaz a sormagasság.
            document.querySelectorAll(".page-eletrajz .e-page").forEach(function (ep) {
                ep.style.setProperty("--e-row-h", pRowH + "px");
            });
        }
        layoutProjectBands();
        layoutEletrajzBands();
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
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleGrids);
    buildAllGrids();
    hydrateContent();

    // ── /projektek/ asztali sávok: text-aware sorok és betűméret ──────────
    // Minden sáv annyi rácssort kap, ahány a szövegblokk tartalmának kell
    // (min 2, max 4), majd a --p-scale a szabad helyhez méretezi a szöveget
    // (0.88–1.18), hogy a blokk kitöltse a cellát. A mérést a valódi
    // offsetHeight-ek adják. Ha nem fér el, ELŐBB a sorok számát növeljük
    // (MAX_ROWS-ig), és csak ha 4 sorral is túllóg, csökkentjük a skálát
    // (MIN_S-ig) — így a szerkesztés során a betűméret nem kisebbedik.
    function projectTextHeight(text) {
        var h = 0;
        for (var i = 0; i < text.children.length; i++) {
            var el = text.children[i];
            var cs = window.getComputedStyle(el);
            var eh = el.offsetHeight;
            // A .p-title-wrap padding-bottom-ját a baseline-mérés (--p-staff-pad)
            // a stáva tényleges helyéhez szűkíti. A sáv mérete (sorok, --p-scale)
            // maradjon a régi foglalással (staffH + 6px) — különben a kisebb
            // padding miatt egy sáv eggyel kevesebb sorra csúszna, és a
            // fél-soros ritmus elmozdul.
            if (el.classList.contains("p-title-wrap")) {
                var staff = el.querySelector(".p-staff");
                var staffH = staff ? parseFloat(window.getComputedStyle(staff).height) || 0 : 0;
                var padNow = parseFloat(cs.paddingBottom) || 0;
                eh = eh - padNow + staffH + 6;
            }
            h += eh + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
        }
        return h;
    }

    // A stáva első vonala a cím baseline-jára üljön, ne a sor-box alá.
    // Mérés: 0×0 inline-block probe a .p-title végén → baseline =
    // probe.getBoundingClientRect().bottom (több soros címnél az utolsó sor
    // baseline-ja); a wrap --p-staff-top-ja = baseline − wrap.top, a
    // --p-staff-pad (padding-bottom) = max(0, baselineOff + staffH − titleBoxH),
    // így a teljes stáva alá is jut hely. A probe-ot mérés után levesszük.
    // Ha a cím rejtett (0 magas), a korábbi érték / a CSS fallback marad.
    function measureProjectStaffBaseline(item) {
        var wrap = item.querySelector(".p-title-wrap");
        if (!wrap) return;
        var title = wrap.querySelector(".p-title");
        var staff = wrap.querySelector(".p-staff");
        if (!title || !staff) return;
        var wrapRect = wrap.getBoundingClientRect();
        var titleRect = title.getBoundingClientRect();
        if (!wrapRect.height || !titleRect.height) return;
        var staffH = staff.getBoundingClientRect().height;
        if (!staffH) return;
        var probe = document.createElement("span");
        probe.setAttribute("aria-hidden", "true");
        probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline;font-size:0;line-height:0;pointer-events:none";
        title.appendChild(probe);
        var baselineY = probe.getBoundingClientRect().bottom;
        title.removeChild(probe);
        var offset = baselineY - wrapRect.top;
        var pad = Math.max(0, offset + staffH - titleRect.height);
        wrap.style.setProperty("--p-staff-top", offset.toFixed(2) + "px");
        wrap.style.setProperty("--p-staff-bottom", "auto");
        wrap.style.setProperty("--p-staff-pad", pad.toFixed(2) + "px");
    }

    function layoutProjectBands() {
        var pages = document.querySelectorAll(".p-page");
        if (!pages.length) return;
        pages.forEach(function (page) {
            if (!page.clientWidth) return; // keskeny nézet: rejtve, marad a mobil akkordeon
            var rowH = parseFloat(page.style.getPropertyValue("--p-row-h")) || 0;
            if (!rowH) return;
            var items = page.querySelectorAll(".p-item");
            for (var k = 0; k < items.length; k++) {
                var item = items[k];
                var text = item.querySelector(".p-text");
                if (!text) continue;
                var tcs = window.getComputedStyle(text);
                var padY = (parseFloat(tcs.paddingTop) || 0) + (parseFloat(tcs.paddingBottom) || 0);
                var MIN_ROWS = 2, MAX_ROWS = 4;
                var MIN_S = 0.88, MAX_S = 1.18;
                var rows = MIN_ROWS, scale = 1;
                item.style.setProperty("--p-rows", String(rows));
                item.style.setProperty("--p-scale", "1");
                // A stáva a cím aktuális baseline-jára ül: a magasságmérés
                // előtt mérjük, hogy a --p-scale változása is érvényesüljön.
                measureProjectStaffBaseline(item);
                var h = projectTextHeight(text);
                if (h <= 0) continue;
                rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.ceil((h + padY) / rowH)));
                for (var pass = 0; pass < 8; pass++) {
                    item.style.setProperty("--p-rows", String(rows));
                    item.style.setProperty("--p-scale", scale.toFixed(3));
                    measureProjectStaffBaseline(item);
                    h = projectTextHeight(text);
                    if (h <= 0) break;
                    var avail = rows * rowH - padY;
                    if (h > avail) {
                        // Előbb több rácssor (a MAX_ROWS-ig), és csak ha 4
                        // sorral is túllóg, jön a skálacsökkentés.
                        if (rows < MAX_ROWS) { rows += 1; scale = 1; continue; }
                        var down = scale * (avail / h) * 0.98;
                        if (down > MIN_S && down < scale - 0.005) { scale = down; continue; }
                        scale = Math.max(MIN_S, Math.min(scale, down));
                        item.style.setProperty("--p-scale", scale.toFixed(3));
                        measureProjectStaffBaseline(item);
                        break;
                    }
                    var up = Math.min(MAX_S, scale * ((avail * 0.94) / h));
                    if (up > scale + 0.01) { scale = up; continue; }
                    break;
                }
            }
        });
    }

    // ── Téma (content/theme.json → font + 6 szín) ────────────────────────
    // A pre-paint script a localStorage cache-ből már az első festésre
    // alkalmazza; itt a hydration a friss content/theme.json-nel szinkronizál
    // és frissíti a cache-t. data-font az <html>-re, a 6 szín inline
    // style-ként a document.documentElement-en (a származtatott --cream /
    // --band / --grid-line a CSS-ben ezekből képződik).
    // ?draft=1 előnézetben a draft `theme`-je nyer, a cache-hez nem nyúlunk.
    var THEME_KEY = "rebi_theme_v1";
    var THEME_FONTS = ["librebaskerville", "ebgaramond", "newsreader", "spectral", "literata", "lora"];
    var THEME_COLOR_VARS = { bg: "--bg", dim: "--dim", ink: "--ink", ink2: "--ink-2", rule: "--rule", accent: "--accent" };
    var THEME_DEFAULT = {
        font: "librebaskerville",
        colors: { bg: "#f4eddf", dim: "#eadfcc", ink: "#221d15", ink2: "#62594a", rule: "#c6b9a1", accent: "#b00d14" }
    };
    var THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;

    function normalizeTheme(raw) {
        var t = raw && typeof raw === "object" ? raw : {};
        var font = typeof t.font === "string" && THEME_FONTS.indexOf(t.font) !== -1 ? t.font : THEME_DEFAULT.font;
        var src = t.colors && typeof t.colors === "object" ? t.colors : {};
        var colors = {};
        for (var k in THEME_COLOR_VARS) {
            if (!Object.prototype.hasOwnProperty.call(THEME_COLOR_VARS, k)) continue;
            var v = src[k];
            colors[k] = typeof v === "string" && THEME_HEX_RE.test(v) ? v.toLowerCase() : THEME_DEFAULT.colors[k];
        }
        return { font: font, colors: colors };
    }

    function applyTheme(theme) {
        var t = normalizeTheme(theme);
        var root = document.documentElement;
        root.setAttribute("data-font", t.font);
        for (var k in THEME_COLOR_VARS) {
            if (!Object.prototype.hasOwnProperty.call(THEME_COLOR_VARS, k)) continue;
            root.style.setProperty(THEME_COLOR_VARS[k], t.colors[k]);
        }
        // A betűcsalád/-metrika váltásával az életrajz bandjeinek sorai is
        // változhatnak: mérjük újra. (A betű betöltése a document.fonts.ready
        // → scheduleGrids úton is újramér.)
        layoutEletrajzBands();
        // Betűcsalád-váltásnál a projektek címeinek baseline-ja is mozdul.
        document.querySelectorAll(".p-page .p-item").forEach(measureProjectStaffBaseline);
        return t;
    }

    function cacheTheme(theme) {
        try { window.localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch (err) { /* ignore */ }
    }

    function hydrateTheme() {
        var draftTheme = draftSection("theme");
        if (draftTheme !== null) {
            applyTheme(draftTheme);
            return Promise.resolve();
        }
        return fetch("/content/theme.json", { cache: "no-store" })
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function (data) {
                var t = applyTheme(data);
                cacheTheme(t);
            })
            .catch(function () { /* a pre-paint cache (vagy alap) marad */ });
    }

    // A /admin/ (Card B) innen hívja a témát a kliensoldali előnézethez.
    window.rebiTheme = {
        applyTheme: applyTheme,
        normalizeTheme: normalizeTheme,
        cacheTheme: cacheTheme,
        KEY: THEME_KEY,
        DEFAULT: THEME_DEFAULT,
        FONTS: THEME_FONTS
    };

    // ── Tartalom-hidratálás (content/*.json) ─────────────────────────────
    // A statikus HTML marad az alapértelmezett (nincs JS / fetch-hiba esetén
    // semmi nem törik). A JSON csak akkor ír a DOM-ba, ha a szöveg eltér.
    // A fetch a böngésző HTTP-cache-ét használja (nincs cache: "no-store").
    // (A változó deklarációja itt szándékos: a hydrateContent() már a fájl
    // elején lefut, mielőtt ez a sor végrehajtódna — inicializálás nélkül
    // nem írja felül a fetchContent() által létrehozott cache-t.)
    var contentCache;

    // Piszkozat-előnézet (/?draft=1): az admin a localStorage
    // "rebi_admin_draft_v1" kulcsában tartja a szerkesztés alatt álló
    // tartalmat ({v:1, content:{altalanos, projektek, elerhetoseg,
    // koncertek, ...}}). Előnézetben a betöltött JSON fölé keverjük: ha a
    // szekciónak van piszkozata, az nyer; ugyanaz a renderer fut.
    var ADMIN_DRAFT_KEY = "rebi_admin_draft_v1";

    function readAdminDraft() {
        try {
            if (new URLSearchParams(window.location.search).get("draft") !== "1") return null;
            var raw = window.localStorage.getItem(ADMIN_DRAFT_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            var content = parsed && parsed.content;
            if (!content || typeof content !== "object") return null;
            return content;
        } catch (err) {
            return null;
        }
    }

    function draftSection(name) {
        var draft = readAdminDraft();
        if (!draft) return null;
        var sec = draft[name];
        return sec === undefined || sec === null ? null : sec;
    }

    // A piszkozat szekciója bejelentkezve, ?draft=1 nélkül is (a /koncertek/
    // naptára a bejelentkezett adminnak a piszkozat koncertjeit mutatja,
    // ugyanazt, amit a szerkesztő nézet lát — így a panelen törölt koncert
    // újratöltés után sem jön vissza, amíg nincs közzétéve).
    function adminDraftSection(name) {
        try {
            var raw = window.localStorage.getItem(ADMIN_DRAFT_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            var content = parsed && parsed.content;
            if (!content || typeof content !== "object") return null;
            var sec = content[name];
            return sec === undefined || sec === null ? null : sec;
        } catch (err) {
            return null;
        }
    }

    // Bejelentkezve a piszkozat a nézetben is él (mint a /koncertek/ naptára):
    // a „Mentés és kilépés” / újratöltés után is a draft látszik, amíg nincs
    // közzétéve. Kijelentkezve a publikált JSON marad.
    function adminDraftFor(name) {
        if (adminSessionState !== true) return null;
        return adminDraftSection(name);
    }

    function fetchContent(name) {
        if (!contentCache) contentCache = {};
        var admNow = adminDraftFor(name);
        if (admNow !== null) return Promise.resolve(admNow);
        if (contentCache[name]) return contentCache[name];
        var p = fetch("/content/" + name + ".json").then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.json();
        }).then(function (data) {
            var draft = draftSection(name);
            if (draft !== null) return draft;
            // A session-válasz közben megérkezett: a draft nyer a szerver felett.
            var adm = adminDraftFor(name);
            if (adm !== null) return adm;
            return data;
        }).catch(function () {
            var draft = draftSection(name);
            if (draft !== null) return draft;
            var adm = adminDraftFor(name);
            if (adm !== null) return adm;
            delete contentCache[name];
            return null;
        });
        contentCache[name] = p;
        return p;
    }

    function contentLang() {
        return document.documentElement.getAttribute("lang") === "en" ? "en" : "hu";
    }

    function setTextIfChanged(el, text) {
        if (!el || typeof text !== "string") return;
        if (el.textContent !== text) el.textContent = text;
    }

    // ── Főoldal hero képe (content/altalanos.json → hero) ───────────────
    // A statikus HTML a 0328-as alapképet hozza (srcset/sizes + preload).
    // Ha a hero.src az alapértelmezett 0328, MARAD a srcset/sizes; feltöltött
    // (más) képnél csak a src él — a srcset/sizes törlődik, és a head
    // <link rel="preload" as="image"> href-je is a hero.src lesz
    // (imagesrcset/imagesizes nélkül). A fókusz (object-position) és az alt
    // a modellből jön; a data-en-alt a nyelvváltáshoz szinkronban marad.
    var HERO_DEFAULT = {
        src: "/assets/photos/0328.jpg",
        focus: "50% 0%",
        zoom: 1,
        alt: { hu: "Pethő Rebeka fuvolával", en: "Pethő Rebeka with her flute" }
    };
    var HERO_FOCUS_RE = /^\d{1,3}% \d{1,3}%$/;
    var heroOrigAttrs = typeof WeakMap === "function" ? new WeakMap() : null;

    // Nagyítás (hero.zoom / projektek[i].photoZoom): 1–3, 2 tizedes, default 1.
    function normPhotoZoom(v) {
        var n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
        if (!isFinite(n)) return 1;
        n = Math.round(n * 100) / 100;
        if (n < 1) n = 1;
        if (n > 3) n = 3;
        return n;
    }
    // zoom > 1 → scale(zoom) + transform-origin a fókusz; zoom 1 → nincs inline
    // transform (a mostani kép pixel-azonos). A --photo-zoom a hover-számításhoz.
    function applyImageZoom(img, zoom, focus) {
        if (!img) return;
        var z = normPhotoZoom(zoom);
        img.style.setProperty("--photo-zoom", String(z));
        if (z > 1) {
            img.style.transform = "scale(" + z + ")";
            img.style.transformOrigin = focus;
        } else {
            img.style.removeProperty("transform");
            img.style.removeProperty("transform-origin");
        }
    }

    function normalizeHero(raw) {
        var h = raw && typeof raw === "object" ? raw : {};
        var alt = h.alt && typeof h.alt === "object" ? h.alt : {};
        var src = typeof h.src === "string" && h.src ? h.src : HERO_DEFAULT.src;
        var focus = typeof h.focus === "string" && HERO_FOCUS_RE.test(h.focus) ? h.focus : HERO_DEFAULT.focus;
        return {
            src: src,
            focus: focus,
            zoom: normPhotoZoom(h.zoom),
            alt: {
                hu: typeof alt.hu === "string" ? alt.hu : HERO_DEFAULT.alt.hu,
                en: typeof alt.en === "string" ? alt.en : HERO_DEFAULT.alt.en
            }
        };
    }

    function applyHeroPreload(hero, isDefault) {
        var link = document.querySelector('link[rel="preload"][as="image"]');
        if (!link) return;
        if (isDefault) {
            if (link.dataset.heroOrigHref !== undefined) {
                link.setAttribute("href", link.dataset.heroOrigHref);
                if (link.dataset.heroOrigSrcset) link.setAttribute("imagesrcset", link.dataset.heroOrigSrcset);
                else link.removeAttribute("imagesrcset");
                if (link.dataset.heroOrigSizes) link.setAttribute("imagesizes", link.dataset.heroOrigSizes);
                else link.removeAttribute("imagesizes");
                delete link.dataset.heroOrigHref;
                delete link.dataset.heroOrigSrcset;
                delete link.dataset.heroOrigSizes;
            }
            return;
        }
        if (link.dataset.heroOrigHref === undefined) {
            link.dataset.heroOrigHref = link.getAttribute("href") || "";
            link.dataset.heroOrigSrcset = link.getAttribute("imagesrcset") || "";
            link.dataset.heroOrigSizes = link.getAttribute("imagesizes") || "";
        }
        link.setAttribute("href", hero.src);
        link.removeAttribute("imagesrcset");
        link.removeAttribute("imagesizes");
    }

    function applyHero(data) {
        var hero = normalizeHero(data && data.hero);
        var isDefault = hero.src === HERO_DEFAULT.src;
        var lang = contentLang();
        var enAlt = hero.alt.en || hero.alt.hu;
        var altText = lang === "en" ? enAlt : hero.alt.hu;
        document.querySelectorAll(".hero-frame img, .m-page-photo img").forEach(function (img) {
            if (!img.isConnected) return;
            if (heroOrigAttrs && !heroOrigAttrs.has(img)) {
                heroOrigAttrs.set(img, {
                    srcset: img.getAttribute("srcset"),
                    sizes: img.getAttribute("sizes")
                });
            }
            var orig = heroOrigAttrs ? heroOrigAttrs.get(img) : null;
            img.style.objectFit = "cover";
            img.style.objectPosition = hero.focus;
            applyImageZoom(img, hero.zoom, hero.focus);
            img.dataset.huAlt = hero.alt.hu;
            img.dataset.enAlt = enAlt;
            img.setAttribute("data-en-alt", enAlt);
            if (img.getAttribute("alt") !== altText) img.setAttribute("alt", altText);
            if (img.getAttribute("src") !== hero.src) img.setAttribute("src", hero.src);
            if (isDefault) {
                if (orig && orig.srcset && img.getAttribute("srcset") !== orig.srcset) img.setAttribute("srcset", orig.srcset);
                if (orig && orig.sizes && img.getAttribute("sizes") !== orig.sizes) img.setAttribute("sizes", orig.sizes);
            } else {
                img.removeAttribute("srcset");
                img.removeAttribute("sizes");
            }
        });
        applyHeroPreload(hero, isDefault);
    }

    function applyAltalanos(data) {
        applyIntro(data);
        applyHero(data);
    }

    function applyIntro(data) {
        if (!data || !data.intro) return;
        var hu = data.intro.hu;
        var en = data.intro.en;
        if (typeof hu !== "string" || typeof en !== "string") return;
        var lang = contentLang();
        document.querySelectorAll(".hero-intro, .m-cell.m-intro").forEach(function (el) {
            if (!el.isConnected) return;
            el.dataset.hu = hu;
            el.dataset.en = en;
            setTextIfChanged(el, lang === "en" ? en : hu);
        });
    }

    function syncDesktopMembers(item, members) {
        var box = item.querySelector(".p-members");
        if (!members.length) {
            if (box && box.parentNode) box.parentNode.removeChild(box);
            return;
        }
        if (!box) {
            var text = item.querySelector(".p-text");
            if (!text) return;
            box = document.createElement("p");
            box.className = "p-members";
            text.appendChild(box);
        }
        var cur = Array.prototype.map.call(box.querySelectorAll(".p-member"), function (sp) {
            var clone = sp.cloneNode(true);
            var seps = clone.querySelectorAll(".p-sep");
            for (var k = 0; k < seps.length; k++) seps[k].parentNode.removeChild(seps[k]);
            return clone.textContent.trim();
        });
        if (cur.length === members.length && cur.every(function (t, idx) { return t === members[idx]; })) return;
        box.textContent = "";
        members.forEach(function (mem, idx) {
            // A vessző az előző tag végére kerül, a tagok közti szóköz pedig
            // a spanok közti szövegcsomópont: így a textContent „A, B, C”
            // (nincs szóköz a vessző előtt), és van törési pont a tagok közt
            // (a .p-member nowrap).
            if (idx > 0) box.appendChild(document.createTextNode(" "));
            var span = document.createElement("span");
            span.className = "p-member";
            span.textContent = mem;
            if (idx < members.length - 1) {
                var sep = document.createElement("span");
                sep.className = "p-sep";
                sep.textContent = ",";
                span.appendChild(sep);
            }
            box.appendChild(span);
        });
    }

    function syncMobileMembers(item, members) {
        var body = item.querySelector(".m-proj-body");
        if (!body) return;
        var ul = body.querySelector(".m-proj-members");
        var label = body.querySelector(".m-proj-members-label");
        if (!members.length) {
            if (ul && ul.parentNode) ul.parentNode.removeChild(ul);
            if (label && label.parentNode) label.parentNode.removeChild(label);
            return;
        }
        if (!ul) {
            label = document.createElement("p");
            label.className = "m-proj-members-label";
            label.textContent = "Tagjai:";
            ul = document.createElement("ul");
            ul.className = "m-proj-members";
            body.appendChild(label);
            body.appendChild(ul);
        } else if (!label) {
            label = document.createElement("p");
            label.className = "m-proj-members-label";
            label.textContent = "Tagjai:";
            body.insertBefore(label, ul);
        }
        var cur = Array.prototype.map.call(ul.children, function (li) { return li.textContent; });
        if (cur.length === members.length && cur.every(function (t, idx) { return t === members[idx]; })) return;
        ul.textContent = "";
        members.forEach(function (mem) {
            var li = document.createElement("li");
            li.textContent = mem;
            ul.appendChild(li);
        });
    }

    // A projektek száma a tartaloméval egyezzen (piszkozat-előnézetben
    // projekt törlése / hozzáadása / átrendezése is látszik): a listát a
    // meglévő utolsó elem klónozásával bővítjük, a fölösleges végeket
    // levágjuk, a mobil panelek id/aria-controls párját újraszámozzuk.
    function syncProjectItems(list) {
        var pList = document.querySelector(".p-list");
        var mGrid = document.querySelector(".m-proj-grid");
        if (pList) {
            var dItems = pList.querySelectorAll(".p-item");
            var dTpl = dItems.length ? dItems[dItems.length - 1] : null;
            while (dItems.length > list.length) {
                pList.removeChild(dItems[dItems.length - 1]);
                dItems = pList.querySelectorAll(".p-item");
                if (dItems.length) dTpl = dItems[dItems.length - 1];
            }
            while (dTpl && dItems.length < list.length) {
                pList.appendChild(dTpl.cloneNode(true));
                dItems = pList.querySelectorAll(".p-item");
            }
        }
        if (mGrid) {
            var mItems = mGrid.querySelectorAll(".m-proj-item");
            var mTpl = mItems.length ? mItems[mItems.length - 1] : null;
            while (mItems.length > list.length) {
                mGrid.removeChild(mItems[mItems.length - 1]);
                mItems = mGrid.querySelectorAll(".m-proj-item");
                if (mItems.length) mTpl = mItems[mItems.length - 1];
            }
            while (mTpl && mItems.length < list.length) {
                var clone = mTpl.cloneNode(true);
                clone.classList.remove("is-open");
                var cBtn = clone.querySelector(".m-proj-head");
                var cPanel = clone.querySelector(".m-proj-panel");
                if (cBtn) cBtn.setAttribute("aria-expanded", "false");
                if (cPanel) { cPanel.setAttribute("inert", ""); cPanel.setAttribute("aria-hidden", "true"); }
                mGrid.appendChild(clone);
                mItems = mGrid.querySelectorAll(".m-proj-item");
            }
            for (var k = 0; k < mItems.length; k++) {
                mItems[k].classList.toggle("m-proj-item--alt", k % 2 === 1);
                var b = mItems[k].querySelector(".m-proj-head");
                var pn = mItems[k].querySelector(".m-proj-panel");
                var pid = "m-proj-" + (k + 1);
                if (b) b.setAttribute("aria-controls", pid);
                if (pn) pn.id = pid;
            }
        }
    }

    // ── /projektek/: kétnyelvű szövegek + fotó ──────────────────────────
    // A szöveg az aktív nyelven jelenik meg: EN, ha a *_en nem üres, különben
    // a magyar (fallback). A [data-hu]/[data-en] attribútumok a nyelvváltás-
    // morphoz kellenek; a közreműködő-lista és a hiányzó/új alcím a
    // nyelvváltás után (a morph végén) épül újra.
    var projectContent = null;
    var projectLangTimer = 0;
    var PROJECT_DEFAULT_PHOTO = "/assets/photos/0328.jpg";
    var PROJECT_DEFAULT_FOCUS = "50% 20%";

    function projectPick(hu, en) {
        var h = typeof hu === "string" ? hu : "";
        var e = typeof en === "string" ? en : "";
        return contentLang() === "en" && e.trim() !== "" ? e : h;
    }
    function projectMemberList(arr) {
        return Array.isArray(arr)
            ? arr.filter(function (m) { return typeof m === "string" && m.length; })
            : [];
    }
    function projectMembersFor(p) {
        var hu = projectMemberList(p.members);
        if (contentLang() === "en") {
            var en = projectMemberList(p.members_en);
            if (en.length) return en;
        }
        return hu;
    }
    function projectFocusOf(p) {
        var f = p && typeof p.photoFocus === "string" ? p.photoFocus.trim() : "";
        return /^\d{1,3}% \d{1,3}%$/.test(f) ? f : PROJECT_DEFAULT_FOCUS;
    }
    function projectZoomOf(p) {
        return normPhotoZoom(p && p.photoZoom);
    }
    function projectTulipSvg() {
        var NS = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", "0 0 100 100");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        var use = document.createElementNS(NS, "use");
        use.setAttribute("href", "#p-tulip");
        svg.appendChild(use);
        return svg;
    }
    function setProjectText(el, hu, en, shown) {
        if (!el) return;
        var h = typeof hu === "string" ? hu : "";
        var e = typeof en === "string" ? en : "";
        el.dataset.hu = h;
        el.dataset.en = e.trim() !== "" ? e : h;
        if (el.__lm) return;   // a morph animálja: a szöveget ő cseréli
        setTextIfChanged(el, shown);
    }
    // A fotó: ha van → <img src=photo> object-position=photoFocus; ha üres →
    // tulipán placeholder. A statikus 0328-as alapképnél marad a srcset/sizes.
    function applyProjectPhoto(box, photo, focus, mobile, zoom, short) {
        if (!box) return;
        // Fél cellával alacsonyabb fotó (adat: photoShort) — csak az asztali .p-photo
        // kapja, a mobil .m-proj-photo marad a 195×121.9-es cella.
        box.classList.toggle("p-photo--short", !mobile && short === true);
        var src = typeof photo === "string" ? photo.trim() : "";
        var img = box.querySelector("img");
        if (src) {
            var isDefault = src === PROJECT_DEFAULT_PHOTO;
            box.classList.remove("p-photo--empty", "m-proj-photo--empty");
            box.removeAttribute("aria-hidden");
            Array.prototype.forEach.call(box.querySelectorAll("svg"), function (sv) {
                if (sv.parentNode) sv.parentNode.removeChild(sv);
            });
            if (!img) {
                img = document.createElement("img");
                img.setAttribute("alt", "");
                img.setAttribute("decoding", "async");
                if (!mobile) img.setAttribute("loading", "lazy");
                if (isDefault) {
                    img.setAttribute("width", "1024");
                    img.setAttribute("height", "1536");
                    img.setAttribute("srcset", "/assets/photos/0328-480.webp 480w, /assets/photos/0328-800.webp 800w, /assets/photos/0328-1200.webp 1200w");
                    img.setAttribute("sizes", "(max-width: 960px) 100vw, 50vw");
                }
                box.appendChild(img);
            }
            if (!isDefault) {
                if (img.hasAttribute("srcset")) img.removeAttribute("srcset");
                if (img.hasAttribute("sizes")) img.removeAttribute("sizes");
            }
            img.style.objectFit = "cover";
            img.style.objectPosition = focus;
            applyImageZoom(img, zoom, focus);
            if (img.getAttribute("src") !== src) img.setAttribute("src", src);
        } else {
            if (img && img.parentNode) img.parentNode.removeChild(img);
            box.classList.add(mobile ? "m-proj-photo--empty" : "p-photo--empty");
            if (!mobile) box.setAttribute("aria-hidden", "true");
            if (!box.querySelector("svg")) box.appendChild(projectTulipSvg());
        }
    }
    function scheduleProjectLang() {
        if (projectLangTimer) { window.clearTimeout(projectLangTimer); projectLangTimer = 0; }
        if (!projectContent) return;
        if (!morphRun) { applyProjects(projectContent); return; }
        projectLangTimer = window.setTimeout(function () {
            projectLangTimer = 0;
            if (morphRun) { scheduleProjectLang(); return; }
            if (projectContent) applyProjects(projectContent);
        }, 90);
    }
    window.addEventListener("site:lang", scheduleProjectLang);

    function applyProjects(list) {
        if (!Array.isArray(list)) return;
        projectContent = list;
        syncProjectItems(list);
        var deskItems = document.querySelectorAll(".p-list .p-item");
        var mobItems = document.querySelectorAll(".m-proj-grid .m-proj-item");
        for (var i = 0; i < list.length; i++) {
            var p = list[i] || {};
            var title = projectPick(p.title, p.title_en);
            var sub = projectPick(p.sub, p.sub_en);
            var desc = projectPick(p.desc, p.desc_en);
            var members = projectMembersFor(p);
            var focus = projectFocusOf(p);
            var photo = typeof p.photo === "string" ? p.photo : "";
            var zoom = projectZoomOf(p);

            var d = deskItems[i];
            if (d && d.isConnected) {
                setProjectText(d.querySelector(".p-title"), p.title, p.title_en, title);
                var dSub = d.querySelector(".p-sub");
                if (sub) {
                    if (dSub) {
                        setProjectText(dSub, p.sub, p.sub_en, sub);
                    } else {
                        var wrap = d.querySelector(".p-title-wrap");
                        var ps = document.createElement("p");
                        ps.className = "p-sub";
                        setProjectText(ps, p.sub, p.sub_en, sub);
                        if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(ps, wrap.nextSibling);
                    }
                } else if (dSub && dSub.parentNode) {
                    dSub.parentNode.removeChild(dSub);
                }
                setProjectText(d.querySelector(".p-desc"), p.desc, p.desc_en, desc);
                syncDesktopMembers(d, members);
                applyProjectPhoto(d.querySelector(".p-photo"), photo, focus, false, zoom, p.photoShort === true);
            }

            var m = mobItems[i];
            if (m && m.isConnected) {
                setProjectText(m.querySelector(".m-proj-title"), p.title, p.title_en, title);
                var mSub = m.querySelector(".m-proj-sub");
                var cell = m.querySelector(".m-proj-cell");
                if (sub) {
                    if (mSub) {
                        setProjectText(mSub, p.sub, p.sub_en, sub);
                    } else if (cell) {
                        var sp = document.createElement("span");
                        sp.className = "m-proj-sub";
                        setProjectText(sp, p.sub, p.sub_en, sub);
                        cell.appendChild(sp);
                    }
                } else if (mSub && mSub.parentNode) {
                    mSub.parentNode.removeChild(mSub);
                }
                setProjectText(m.querySelector(".m-proj-desc"), p.desc, p.desc_en, desc);
                syncMobileMembers(m, members);
                applyProjectPhoto(m.querySelector(".m-proj-photo"), photo, focus, true, zoom);
            }
        }
        // A sávok magassága a szövegtől függ: hidratálás után újramérünk.
        layoutProjectBands();
    }

    // A /elerhetoseg/ e-mail és telefon értéke a .c-val szöveg — a boríték
    // (a.c-link) szerkesztő módban nem link: a mailto:/tel: href lekerül, így
    // kattintásra nem nyílik mail-kliens / tárcsázó; a valódi lapon a link
    // marad. Ugyanez a minta a közösségi linkekre (a.c-soc-link) is:
    // szerkesztés közben azok sem navigálnak (href le, data-href-be).
    // A data-href az eredeti href-et őrzi, hogy a kilépés visszaadja.
    var CONTACT_LINK_SEL = ".page-elerhetoseg a.c-link, .page-elerhetoseg a.c-soc-link";
    function unlockContactLinks() {
        document.querySelectorAll(CONTACT_LINK_SEL).forEach(function (a) {
            if (!a.hasAttribute("data-href")) {
                if (!a.hasAttribute("href")) return;
                a.setAttribute("data-href", a.getAttribute("href") || "");
            }
            a.removeAttribute("href");
            a.setAttribute("data-edit-link", "1");
        });
    }
    function relockContactLinks() {
        document.querySelectorAll(".page-elerhetoseg a.c-link[data-edit-link], .page-elerhetoseg a.c-soc-link[data-edit-link]").forEach(function (a) {
            var h = a.getAttribute("data-href");
            if (h) a.setAttribute("href", h);
            a.removeAttribute("data-href");
            a.removeAttribute("data-edit-link");
        });
    }

    // ── /elerhetoseg/ közösségi linkek (legfeljebb 4: {name, url}) ──────────
    // A sort a `socials` tömbből ÉPÍTJÜK (2–4 elem), az asztali
    // .c-d-socials és a mobil .c-socials konténerbe is:
    //   2 elem  → bal a [0] (.c-soc--a), jobb a [1] (.c-soc--b), a tulipán
    //             középen (asztal 648 / mobil 490.5);
    //   3 elem  → a [2] (.c-soc--c) a középső oszlopban (asztal a D oszlop
    //             közepe, x 720; mobil a két meglévő között, x≈195), a
    //             tulipán 3/4 cellával feljebb (567 / 399.2);
    //   4 elem  → 2×2 elrendezés (.is-four, nincs .is-three): a/c a bal, b/d a
    //             jobb oszlopban (asztal 3 oszlop, mobil 2 oszlop), a tulipán
    //             a 2 linkes helyén (648 / 490.6);
    //   3 elem, szerkesztés → c-edit-three: a tulipán rejtve, a + a tulipán
    //             3-linkes helyén (540 / 416.5);
    //   < 4 elem → a sorban a + jel (.c-social-add, csak szerkesztés módban
    //             látszik) a tulipán régi helyén.
    // Szerkesztés módban minden social alatt apró URL sor áll (.c-soc-url),
    // a linkek némák (data-href). A törlés minden bejegyzésnél (e-mail,
    // telefon, social) a stáva helyén megjelenő kuka gomb (.c-trash).
    var CONTACT_SOCIAL_MAX = 4;
    var CONTACT_SOCIAL_LETTERS = ["a", "b", "c", "d"];
    var CONTACT_URL_RE = /^https?:\/\/\S+$/i;

    // Kuka ikon (a #c-trash symbol az /elerhetoseg/ lap .c-defs-ében él).
    function trashIconSvg() {
        var svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", "c-trash-icon");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        var use = document.createElementNS(SVG_NS, "use");
        use.setAttribute("href", "#c-trash");
        svg.appendChild(use);
        return svg;
    }

    // A socials lista a modellből; régi {instagram, facebook} → socials.
    function contactSocialsOf(data) {
        var out = [];
        if (!data || typeof data !== "object") return out;
        if (Array.isArray(data.socials)) {
            for (var i = 0; i < data.socials.length && out.length < CONTACT_SOCIAL_MAX; i++) {
                var s = data.socials[i];
                if (!s || typeof s !== "object") continue;
                out.push({
                    name: typeof s.name === "string" ? s.name : "",
                    url: typeof s.url === "string" ? s.url : ""
                });
            }
            return out;
        }
        if (typeof data.instagram === "string" && data.instagram) out.push({ name: "Instagram", url: data.instagram });
        if (typeof data.facebook === "string" && data.facebook) out.push({ name: "Facebook", url: data.facebook });
        return out;
    }

    function buildContactSocial(item, index, total, editing) {
        var letter = CONTACT_SOCIAL_LETTERS[index] || String(index + 1);
        var en = currentLang() === "en";
        var box = document.createElement("div");
        box.className = "c-soc c-soc--" + letter;
        box.setAttribute("data-social-index", String(index));

        var url = typeof item.url === "string" ? item.url.trim() : "";
        var link;
        if (CONTACT_URL_RE.test(url)) {
            link = document.createElement("a");
            link.className = "c-soc-link";
            if (editing) {
                link.setAttribute("data-href", url);
                link.setAttribute("data-edit-link", "1");
            } else {
                link.setAttribute("href", url);
            }
            // Névtelen (még ki nem töltött) social: a linknek legyen neve.
            if (!item.name) link.setAttribute("aria-label", url);
        } else {
            // Üres / nem http(s) URL: link nélkül (span).
            link = document.createElement("span");
            link.className = "c-soc-link c-soc-link--nolink";
        }
        var wrap = document.createElement("span");
        wrap.className = "c-val-wrap";
        var val = document.createElement("span");
        val.className = "c-val c-soc-name";
        if (item.name) val.textContent = item.name;
        else val.setAttribute("data-ph", en ? "Name" : "Név");
        var staff = document.createElement("span");
        staff.className = "c-staff nav-staff";
        staff.setAttribute("aria-hidden", "true");
        for (var k = 0; k < 5; k++) staff.appendChild(document.createElement("i"));
        wrap.appendChild(val);
        wrap.appendChild(staff);
        // Kuka gomb a stáva helyén (CSS: csak html.is-editing alatt látszik);
        // a bejegyzés teljes törlése (social:<i> splice a draftból).
        var trash = document.createElement("button");
        trash.type = "button";
        trash.className = "c-trash";
        trash.setAttribute("data-del-entry", "social:" + index);
        var delHu = (item.name || "Social link") + " eltávolítása";
        var delEn = "Remove " + (item.name || "social link");
        trash.setAttribute("aria-label", en ? delEn : delHu);
        trash.setAttribute("data-en-aria-label", delEn);
        trash.setAttribute("data-hu-aria-label", delHu);
        trash.appendChild(trashIconSvg());
        wrap.appendChild(trash);
        link.appendChild(wrap);
        box.appendChild(link);

        // Szerkesztés mód kellékei (CSS rejti, ha nem is-editing): apró URL
        // sor a név alatt.
        var meta = document.createElement("span");
        meta.className = "c-soc-meta";
        var urlRow = document.createElement("span");
        urlRow.className = "c-soc-url" + (url ? "" : " is-empty")
            + (CONTACT_URL_RE.test(url) ? "" : " is-invalid");
        urlRow.textContent = url || (en ? "Add URL" : "URL hozzáadása");
        meta.appendChild(urlRow);
        box.appendChild(meta);
        return box;
    }

    function applyContactSocials(socials) {
        var editing = document.documentElement.classList.contains("is-editing");
        var en = currentLang() === "en";
        // Nyilvános módban csak az érvényes http(s) URL-ű bejegyzés jelenik meg;
        // az üres / hibás URL-ű teljesen rejtve (ne maradjon névtelen, link
        // nélküli elem a nyilvános lapon). Szerkesztés módban minden látszik,
        // hogy ki lehessen tölteni.
        var shown = editing ? socials : socials.filter(function (s) {
            var u = s && typeof s.url === "string" ? s.url.trim() : "";
            return CONTACT_URL_RE.test(u);
        });
        document.querySelectorAll(".page-elerhetoseg .c-d-socials, .page-elerhetoseg .c-socials").forEach(function (box) {
            box.replaceChildren();
            box.classList.toggle("is-three", shown.length === 3);
            box.classList.toggle("is-four", shown.length >= 4);
            box.setAttribute("data-socials", String(shown.length));
            shown.forEach(function (item, i) {
                box.appendChild(buildContactSocial(item, i, shown.length, editing));
            });
            if (shown.length < CONTACT_SOCIAL_MAX) {
                var add = document.createElement("button");
                add.type = "button";
                add.className = "c-social-add";
                add.setAttribute("aria-label", en ? "Add social link" : "Social link hozzáadása");
                add.textContent = "+";
                box.appendChild(add);
            }
        });
        // A tulipán: 3 socialnál (a nyilvános lapon is) 1 cellával feljebb
        // (c-flower-up2: 540 / 368.7); szerkesztés módban 2 socialnál a + jel
        // áll a régi helyén, ilyenkor csak 3/4 cellával (c-flower-up: 567 /
        // 399.2); 2 social nyilvánosan és 4 socialnál a helyén (648 / 490.6).
        // 3 social szerkesztés módban (c-edit-three) a tulipán rejtve, a + a
        // tulipán 3-linkes helyén áll (CSS).
        var main = document.querySelector("main.page-elerhetoseg");
        if (main) {
            main.setAttribute("data-socials", String(shown.length));
            main.classList.toggle("c-flower-up2", shown.length === 3);
            main.classList.toggle("c-flower-up", shown.length < 3 && editing);
            main.classList.toggle("c-edit-three", editing && shown.length === 3);
            main.classList.toggle("c-socials-four", shown.length >= 4);
        }
    }

    // ── /elerhetoseg/ e-mail / telefon blokkok slotjai ─────────────────────
    // A maradék bejegyzések sorrendben a két helyet töltik ki:
    //   slot 1 = bal oldali slab (asztal grid-column 2/6, row 2; mobil row 1),
    //   slot 2 = jobb oldali slab (c-slab--rev, reveal--r; asztal 3/7, row 3;
    //            mobil row 2). Ha csak egy marad, az az 1. helyre kerül; ha
    //            egyik sem, mindkét blokk eltűnik (c-slot-none).
    function setContactBlockSlot(block, slot) {
        if (!block) return;
        var rev = slot === 2;
        block.classList.toggle("c-slot-1", slot === 1);
        block.classList.toggle("c-slot-2", slot === 2);
        block.classList.toggle("c-slot-none", slot === 0);
        block.classList.toggle("c-toggle--rev", rev);
        var slab = block.querySelector(".c-slab");
        var reveal = block.querySelector(".c-reveal");
        if (slab) slab.classList.toggle("c-slab--rev", rev);
        if (reveal) {
            reveal.classList.toggle("c-reveal--r", rev);
            reveal.classList.toggle("c-reveal--l", !rev);
        }
        if (slot === 0) {
            // Rejtve zárt állapotban vár; ha újra kitöltődik, zártan jelenik meg.
            block.classList.remove("is-open");
            if (slab) slab.setAttribute("aria-expanded", "false");
            if (reveal) reveal.setAttribute("inert", "");
        }
    }

    function applyContactSlots(hasEmail, hasPhone) {
        var emailSlot = (hasEmail && hasPhone) || (hasEmail && !hasPhone) ? 1 : 0;
        var phoneSlot = hasPhone && hasEmail ? 2 : (hasPhone ? 1 : 0);
        document.querySelectorAll(".page-elerhetoseg .c-d-r1").forEach(function (b) {
            setContactBlockSlot(b, emailSlot);
        });
        document.querySelectorAll(".page-elerhetoseg .c-d-r2").forEach(function (b) {
            setContactBlockSlot(b, phoneSlot);
        });
        document.querySelectorAll(".page-elerhetoseg .c-m-r1").forEach(function (b) {
            setContactBlockSlot(b, emailSlot);
        });
        document.querySelectorAll(".page-elerhetoseg .c-m-r2").forEach(function (b) {
            setContactBlockSlot(b, phoneSlot);
        });
    }

    function applyContact(data) {
        if (!data || typeof data !== "object") return;
        // Szerkesztő módban (html.is-editing) a boríték-linkek némák: az e-mail
        // és a telefon a .c-val szövegként szerkeszthető, nem mailto:/tel: link.
        if (document.documentElement.classList.contains("is-editing")) unlockContactLinks();
        // E-mail / telefon blokkok slotjai: a nem üres bejegyzések sorrendben
        // a két helyet töltik ki; az üres blokk eltűnik, ha mindkettő üres.
        if (typeof data.email === "string" || typeof data.phone === "string") {
            var hasEmail = typeof data.email === "string" && data.email.trim() !== "";
            var hasPhone = typeof data.phone === "string" && data.phone.trim() !== "";
            applyContactSlots(hasEmail, hasPhone);
        }
        if (typeof data.email === "string" && data.email) {
            document.querySelectorAll('.page-elerhetoseg a[href^="mailto:"], .page-elerhetoseg a[data-href^="mailto:"]').forEach(function (a) {
                if (a.hasAttribute("href")) a.setAttribute("href", "mailto:" + data.email);
                if (a.hasAttribute("data-href")) a.setAttribute("data-href", "mailto:" + data.email);
                var val = a.querySelector(".c-val");
                if (val) {
                    val.dataset.hu = data.email;
                    val.dataset.en = data.email;
                    setTextIfChanged(val, data.email);
                }
            });
        }
        if (typeof data.phone === "string" && data.phone) {
            var tel = "tel:" + data.phone.replace(/\s+/g, "");
            document.querySelectorAll('.page-elerhetoseg a[href^="tel:"], .page-elerhetoseg a[data-href^="tel:"]').forEach(function (a) {
                if (a.hasAttribute("href")) a.setAttribute("href", tel);
                if (a.hasAttribute("data-href")) a.setAttribute("data-href", tel);
                var val = a.querySelector(".c-val");
                if (val) {
                    val.dataset.hu = data.phone;
                    val.dataset.en = data.phone;
                    setTextIfChanged(val, data.phone);
                }
            });
        }
        // Közösségi linkek: a socials tömbből épül a sor (2 vagy 3 elem).
        // Régi alak ({instagram, facebook}) → socials; ha a data egyáltalán
        // nem hoz social-információt, a DOM érintetlen marad.
        if (Array.isArray(data.socials) || "instagram" in data || "facebook" in data) {
            applyContactSocials(contactSocialsOf(data));
        }
    }

    // ── /felvetelek/: videó-lista a content/felvetelek.json-ből ───────────
    // A statikus HTML két demó felvétele a no-JS / fetch-hiba esés. Ha a JSON
    // megjön, a .r-page (asztali) és a .m-page-grid (keskeny) tartalmát a
    // felvetelek.items tömbből ÉPÍTJÜK ÚJRA — ugyanaz a renderer mindkettőre.
    // Üres tömb → üres .r-page / üres mobil rács (a main min-height kitölti).
    var YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
    var VIMEO_RE = /^vimeo:(\d+)(?:\?h=([0-9a-fA-F]+))?$/;
    var DM_RE = /^dailymotion:([A-Za-z0-9]+)$/;
    var FILE_RE = /^file:(https?:\/\/\S+)$/i;
    var YT_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    var EMBED_ALLOW = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

    // Típusos `video` mező → beágyazás. YouTube = puszta 11 jegyű id (a régi
    // alak), vimeo:<id>[?h=…], dailymotion:<id>, file:<url>. null = érvénytelen.
    function felvetelEmbed(video) {
        var v = typeof video === "string" ? video : "";
        if (YT_ID_RE.test(v)) {
            return { kind: "iframe", provider: "youtube", src: "https://www.youtube-nocookie.com/embed/" + v };
        }
        var m = VIMEO_RE.exec(v);
        if (m) {
            return {
                kind: "iframe", provider: "vimeo",
                src: "https://player.vimeo.com/video/" + m[1] + (m[2] ? "?h=" + m[2].toLowerCase() : "")
            };
        }
        m = DM_RE.exec(v);
        if (m) {
            return {
                kind: "iframe", provider: "dailymotion",
                src: "https://www.dailymotion.com/embed/video/" + m[1]
            };
        }
        m = FILE_RE.exec(v);
        if (m) return { kind: "video", provider: "file", src: m[1] };
        return null;
    }

    function felvetelTitleOf(item) {
        var t = item && item.title && typeof item.title === "object" ? item.title : {};
        return {
            hu: typeof t.hu === "string" ? t.hu : "",
            en: typeof t.en === "string" ? t.en : ""
        };
    }

    function buildFelvetel(item, index, mobile) {
        var lang = contentLang();
        var title = felvetelTitleOf(item);
        var enOk = title.en.trim() !== "";
        var shown = lang === "en" && enOk ? title.en : title.hu;
        var even = index % 2 === 0;

        var wrap = document.createElement("article");
        wrap.className = (mobile ? "m-rec-item" : "rec-item") +
            (even ? "" : (mobile ? " m-rec-item--alt" : " rec-item--alt"));
        // Sávonként 3 (mobilon 2) sor + FÉL sor hézag: a .r-page sávjai fél
        // sorosak, így a sáv 6 fél sor. Asztalon a fejléc után FÉL sor jön a
        // tartalom előtt: 7i+2. Mobilon a .m-page-grid sávjai NEGYED sorosak
        // (a hézag negyed cella): a sáv 8 negyed sor, és nincs üres sor elöl:
        // 9i+1 negyed sor.
        wrap.style.gridRow = mobile
            ? ((9 * index + 1) + " / span 8")
            : ((7 * index + 2) + " / span 6");

        var vid = document.createElement("div");
        vid.className = mobile ? "m-rec-video" : "rec-video";
        var embed = felvetelEmbed(item.video);
        if (!embed) return wrap;
        var player;
        if (embed.kind === "video") {
            player = document.createElement("video");
            player.setAttribute("controls", "");
            player.setAttribute("playsinline", "");
            player.setAttribute("preload", "metadata");
            player.setAttribute("src", embed.src);
            player.setAttribute("title", shown);
            player.dataset.huTitle = title.hu;
            player.dataset.enTitle = enOk ? title.en : title.hu;
        } else {
            player = document.createElement("iframe");
            player.setAttribute("src", embed.src);
            player.setAttribute("title", shown);
            player.setAttribute("loading", "lazy");
            player.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            player.setAttribute("allow", embed.provider === "youtube" ? YT_ALLOW : EMBED_ALLOW);
            player.setAttribute("allowfullscreen", "");
            player.dataset.huTitle = title.hu;
            player.dataset.enTitle = enOk ? title.en : title.hu;
        }
        vid.appendChild(player);

        var h = document.createElement("h2");
        h.className = mobile ? "m-rec-title" : "rec-title";
        h.dataset.hu = title.hu;
        // EN hiányában a data-en a HU-t ismétli: az oldal magyarul marad és
        // a nyelvváltás-morph sem indít (a szöveg nem változik).
        h.dataset.en = enOk ? title.en : title.hu;
        h.textContent = shown;

        wrap.appendChild(vid);
        wrap.appendChild(h);
        return wrap;
    }

    function applyFelvetelek(data) {
        if (!data || !Array.isArray(data.items)) return;
        var page = document.querySelector("main.page-felvetelek");
        if (!page) return;
        var items = data.items.filter(function (it) {
            return it && typeof it === "object" &&
                typeof it.video === "string" && !!felvetelEmbed(it.video);
        });
        var rPage = page.querySelector(".r-page");
        if (rPage) {
            var frag = document.createDocumentFragment();
            items.forEach(function (it, i) { frag.appendChild(buildFelvetel(it, i, false)); });
            rPage.replaceChildren(frag);
        }
        var mGrid = page.querySelector(".m-page .m-page-grid");
        if (mGrid) {
            var mfrag = document.createDocumentFragment();
            items.forEach(function (it, i) { mfrag.appendChild(buildFelvetel(it, i, true)); });
            mGrid.replaceChildren(mfrag);
        }
    }

    // ── /eletrajz/: szekciók (kicker + bekezdés + lista) a 7 oszlopos rácson ──
    // A content/eletrajz.json sections tömbjéből ÉPÍTJÜK ÚJRA a .e-list
    // (asztali bandek) és a .e-m-list (keskeny, egy oszlop) tartalmát —
    // ugyanaz a renderer mindkettőre. Nyelv szerint: en, ha nem üres,
    // különben hu. A bandek sorainak számát (--e-rows) a layoutEletrajzBands
    // méri (a sor magassága a fejlécé, --e-row-h); a tartalom vertikálisan
    // középen áll. Nyelvváltásra a séma a scheduleProjectLang mintájára a
    // morph végén épít újra.
    var eletrajzContent = null;
    var eletrajzLangTimer = 0;

    function eletrajzPair(v) {
        var o = v && typeof v === "object" ? v : {};
        return {
            hu: typeof o.hu === "string" ? o.hu : "",
            en: typeof o.en === "string" ? o.en : ""
        };
    }

    function eletrajzSectionsOf(data) {
        var arr = data && Array.isArray(data.sections) ? data.sections : [];
        return arr.map(function (sec) {
            sec = sec && typeof sec === "object" ? sec : {};
            var list = sec.list && typeof sec.list === "object" ? sec.list : {};
            var items = Array.isArray(list.items) ? list.items : [];
            return {
                title: eletrajzPair(sec.title),
                text: eletrajzPair(sec.text),
                list: {
                    title: eletrajzPair(list.title),
                    items: items.map(function (it) {
                        it = it && typeof it === "object" ? it : {};
                        return {
                            label: typeof it.label === "string" ? it.label : "",
                            hu: typeof it.hu === "string" ? it.hu : "",
                            en: typeof it.en === "string" ? it.en : ""
                        };
                    })
                }
            };
        });
    }

    // A megjelenő szöveg: EN, ha nem üres, különben a magyar (fallback).
    function eletrajzShown(pair) {
        return contentLang() === "en" && pair.en.trim() !== "" ? pair.en : pair.hu;
    }

    function eletrajzBiText(el, pair, shown) {
        el.dataset.hu = pair.hu;
        el.dataset.en = pair.en.trim() !== "" ? pair.en : pair.hu;
        el.textContent = shown;
    }

    function buildEletrajzSection(sec, index, mobile) {
        var wrap = document.createElement("li");
        wrap.className = mobile ? "e-m-item" : "e-item";

        var textCol = document.createElement("div");
        textCol.className = "e-text";

        var kicker = document.createElement("p");
        kicker.className = "e-kicker";
        var ktitle = document.createElement("span");
        ktitle.className = "e-ktitle";
        eletrajzBiText(ktitle, sec.title, eletrajzShown(sec.title));
        kicker.appendChild(ktitle);
        textCol.appendChild(kicker);

        if (sec.text.hu.trim() !== "" || sec.text.en.trim() !== "") {
            var body = document.createElement("p");
            body.className = "e-body";
            eletrajzBiText(body, sec.text, eletrajzShown(sec.text));
            textCol.appendChild(body);
        }
        wrap.appendChild(textCol);

        // Üres lista (0 elem): a publikus lapon nincs lista-oszlop (se
        // .e-ltitle, se .e-items) — csak a bekezdés marad. Szerkesztés módban
        // a lista-oszlop helyén egy kattintható felirat nyitja a per-item
        // szerkesztőt, hogy üres listához is lehessen elemet felvenni.
        if (sec.list.items.length) {
            var hasLTitle = sec.list.title.hu.trim() !== "" || sec.list.title.en.trim() !== "";
            var listCol = document.createElement("div");
            listCol.className = "e-col-list";
            if (hasLTitle) {
                var ltitle = document.createElement("p");
                ltitle.className = "e-ltitle";
                eletrajzBiText(ltitle, sec.list.title, eletrajzShown(sec.list.title));
                listCol.appendChild(ltitle);
            }
            var ul = document.createElement("ul");
            ul.className = "e-items";
            sec.list.items.forEach(function (it) {
                var li = document.createElement("li");
                if (it.label.trim() !== "") {
                    var lab = document.createElement("span");
                    lab.className = "e-label";
                    lab.textContent = it.label;
                    li.appendChild(lab);
                }
                var val = document.createElement("span");
                val.className = "e-val";
                var pair = { hu: it.hu, en: it.en };
                eletrajzBiText(val, pair, eletrajzShown(pair));
                li.appendChild(val);
                ul.appendChild(li);
            });
            listCol.appendChild(ul);
            wrap.appendChild(listCol);
        } else if (document.documentElement.classList.contains("is-editing")) {
            var emptyCol = document.createElement("div");
            emptyCol.className = "e-col-list e-col-list--empty";
            var hint = document.createElement("span");
            hint.className = "e-list-empty";
            hint.textContent = contentLang() === "en" ? "+ Add list" : "+ Lista hozzáadása";
            emptyCol.appendChild(hint);
            wrap.appendChild(emptyCol);
        }
        return wrap;
    }

    function applyEletrajz(data) {
        if (!data || typeof data !== "object") return;   // fetch-hiba: marad, ami van
        eletrajzContent = data;
        var page = document.querySelector("main.page-eletrajz");
        if (!page) return;
        var sections = eletrajzSectionsOf(data);
        var desk = page.querySelector(".e-list");
        var mob = page.querySelector(".e-m-list");
        // Az asztali CV-gomb blokkja (a statikus HTML-ből) a legutóbbi bandben
        // lakik, a .e-list replaceChildren()-je pedig elsöpörné: előbb kiemeljük,
        // a rebuild után az új utolsó bandhez tesszük vissza.
        var hostBox = page.querySelector(".e-page");
        var dlw = hostBox && hostBox.querySelector(".e-dl-wrap:not(.e-dl-wrap--m)");
        if (dlw && dlw.parentNode) dlw.parentNode.removeChild(dlw);
        [[desk, false], [mob, true]].forEach(function (pair) {
            var host = pair[0];
            if (!host) return;
            var frag = document.createDocumentFragment();
            sections.forEach(function (sec, i) { frag.appendChild(buildEletrajzSection(sec, i, pair[1])); });
            host.replaceChildren(frag);
        });
        // Asztali CV-letöltés gomb az utolsó (Nyelvek) band jobb oszlopába
        // (col 5/7, a band tetején). 0 szekció esetén marad a lapon, a régi
        // helyén. Többszöri hívás (nyelvváltás, szerkesztés, modell-változás)
        // nem duplikál: a wrap mindig egy példány, az aktuális utolsó bandben.
        var lastItem = desk && desk.querySelector(".e-item:last-child");
        if (dlw) {
            if (lastItem) lastItem.appendChild(dlw);
            else if (hostBox) hostBox.appendChild(dlw);
        }
        layoutEletrajzBands();
    }

    // A bandek sorainak száma tartalom-függő: max(2, ceil(max(szöveg, lista)
    // / sorMagasság)), legfeljebb 6. A tartalom nem skálázódik, csak a sorok
    // száma nő. A betű metrikája téma- és nyelvváltáskor is változik →
    // ilyenkor újramérünk (layoutEletrajzBands hívások).
    function layoutEletrajzBands() {
        var page = document.querySelector("main.page-eletrajz");
        if (!page) return;
        var host = page.querySelector(".e-page");
        if (!host || !host.clientWidth) return;
        var rowH = parseFloat(host.style.getPropertyValue("--e-row-h")) || 0;
        if (!rowH) return;
        var items = host.querySelectorAll(".e-item");
        var MIN_ROWS = 2, MAX_ROWS = 6;
        for (var k = 0; k < items.length; k++) {
            var it = items[k];
            var h = 0;
            var text = it.querySelector(".e-text");
            var list = it.querySelector(".e-col-list");
            if (text) h = Math.max(h, text.offsetHeight);
            if (list) h = Math.max(h, list.offsetHeight);
            var rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.ceil(h / rowH)));
            it.style.setProperty("--e-rows", String(rows));
        }
    }

    function scheduleEletrajzLang() {
        if (eletrajzLangTimer) { window.clearTimeout(eletrajzLangTimer); eletrajzLangTimer = 0; }
        if (!eletrajzContent) return;
        if (!morphRun) { applyEletrajz(eletrajzContent); return; }
        eletrajzLangTimer = window.setTimeout(function () {
            eletrajzLangTimer = 0;
            if (morphRun) { scheduleEletrajzLang(); return; }
            if (eletrajzContent) applyEletrajz(eletrajzContent);
        }, 90);
    }
    window.addEventListener("site:lang", scheduleEletrajzLang);

    // A látható lap tartalom-szekciói: [név, applyX] — a hidratálás és a
    // bejelentkezés utáni piszkozat-ráhúzás ugyanazt a listát használja.
    function contentSectionsFor(main) {
        var list = [];
        if (main.querySelector(".hero-intro, .m-cell.m-intro")) list.push(["altalanos", applyAltalanos]);
        if (main.querySelector(".p-list, .m-proj-grid")) list.push(["projektek", applyProjects]);
        if (main.classList.contains("page-elerhetoseg")) list.push(["elerhetoseg", applyContact]);
        if (main.classList.contains("page-felvetelek")) list.push(["felvetelek", applyFelvetelek]);
        if (main.classList.contains("page-eletrajz")) list.push(["eletrajz", applyEletrajz]);
        return list;
    }

    function hydrateContent() {
        var main = document.querySelector("main.page");
        if (!main) return Promise.resolve();
        var tasks = contentSectionsFor(main).map(function (pair) {
            return fetchContent(pair[0]).then(pair[1]);
        });
        // A helyben szerkesztő (inline-edit.js) a hidratálás UTÁN köti a
        // data-edit attribútumokat (a mezőtérkép a tartalom-modellre épül).
        return Promise.all(tasks).then(function () {
            try {
                window.dispatchEvent(new CustomEvent("site:hydrated"));
            } catch (err) { /* ignore */ }
        });
    }

    // A hidratálás még a /api/admin/session válasza előtt futhat (szerver-adat):
    // a bejelentkezés megérkezésekor a piszkozat szekcióit ráhúzzuk a lapra.
    function applyAdminDraftSections() {
        var main = document.querySelector("main.page");
        if (!main) return;
        contentSectionsFor(main).forEach(function (pair) {
            var sec = adminDraftFor(pair[0]);
            if (sec === null) return;
            try { pair[1](sec); } catch (err) { /* ignore */ }
        });
    }

    // ── /koncertek/: félmagas naptár ────────────────────────────────────
    // Rács: 7 oszlop (a fejléc hét cellája) × N látható sor, a sor magassága
    // --row-h. A sorok rétege 3N−2 hetet tartalmaz (k = −(N−1) … 2(N−1)),
    // a nézet ettől a rétegtől csúszik (shift ∈ {−1, 0, +1}). A cellák
    // talapzata (szám, hónap, naprövidítés, tulipán) statikus; a gombok
    // minden nézethez újraszámolódnak.
    var I18N = {
        hu: {
            wdShort: ["H", "K", "SZE", "CSÜ", "P", "SZO", "V"],
            wdLong: ["hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"],
            months: ["január", "február", "március", "április", "május", "június",
                     "július", "augusztus", "szeptember", "október", "november", "december"],
            monthsAbbr: ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.",
                         "júl.", "aug.", "szept.", "okt.", "nov.", "dec."],
            past: "Korábbi",
            next: "Következő",
            pastAria: "Korábbi koncertek megjelenítése",
            nextAria: "Következő koncertek megjelenítése",
            concert: "koncert",
            today: "ma",
            upcomingEmpty: "Hamarosan új koncertek.",
            contact: "Kapcsolat",
            tickets: "Jegyek",
            close: "Bezárás",
            delConcert: "Koncert törlése",
            delConcertConfirm: "Biztosan törlöd? Kattints újra"
        },
        en: {
            wdShort: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
            wdLong: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
            months: ["January", "February", "March", "April", "May", "June",
                     "July", "August", "September", "October", "November", "December"],
            monthsAbbr: ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                         "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
            past: "Past",
            next: "Next",
            pastAria: "Show past concerts",
            nextAria: "Show next concerts",
            concert: "concert",
            today: "today",
            upcomingEmpty: "New concerts coming soon.",
            contact: "Contact",
            tickets: "Tickets",
            close: "Close",
            delConcert: "Delete concert",
            delConcertConfirm: "Delete this concert? Click again"
        }
    };

    var ARROW_UP = "M12 20V5M5.5 11.5 12 5l6.5 6.5";
    var ARROW_DOWN = "M12 4V19M5.5 12.5 12 19l6.5-6.5";
    var SVG_NS = "http://www.w3.org/2000/svg";

    var cal = {
        main: null,
        rowsEl: null,
        viewportEl: null,
        controlsEl: null,
        fadeEl: null,
        wheelBusy: false,
        wheelGesture: false,
        shift: 0,
        N: 0,
        rowH: 0,
        startMonday: null,
        concertKeys: null,   // null = nincs betöltött adat
        concerts: null,      // [{date: Date, key, item}] rendezve (mobil lista)
        upOpen: null,        // a mobil listában nyitva lévő sor kulcsa (vagy null)
        pastAnchor: true,    // belépéskor az első közelgő sor a nézet tetejére (múlt-sorok felül)
        loading: false,
        loaded: false,
        head: false,         // éppen a fejléc-cellában ül-e a fel-gomb (split)
        splitP: 0,           // a split-morph időbeli állapota: 0 = nincs split, 1 = kész
        splitV: 0,           // a split-morph ív menti állapota (0..1) — ebből indul a visszafordulás
        splitRaf: 0,         // futó split-morph rAF (0 = nincs)
        arrowRaf: 0,         // a split-ből kilépő nyíl saját csúszása (rAF)
        arrowEl: null,       // az éppen animált nyíl-fél
        shiftDir: 0,         // az utolsó lépés iránya (±1)
        shiftBusyUntil: 0,   // meddig fut a shift-transition (performance.now())
        shiftMs: 420,        // a shift-transition hossza (CSS-ből)
        shiftPending: 0,     // a futó shift-transition alatt várakozó lépés (±1, 0 = nincs)
        shiftFlushTimer: 0,  // a várakozó lépés indítására őrködő időzítő
        panelEl: null,       // a nyitott (vagy záródó) koncert-panel eleme
        panelOpen: false,
        panelPendingOpen: null,
        panelItem: null,     // a panelben mutatott koncert rekord
        panelDate: null,     // Date
        panelButton: null,   // az indító tulipán-gomb (fókusz visszaadása)
        panelRemoveTimer: 0
    };

    function calLang() {
        return document.documentElement.getAttribute("data-lang") === "en" ? "en" : "hu";
    }

    function isNarrow() {
        return !!(window.matchMedia && window.matchMedia("(max-width: 960px)").matches);
    }

    // "19:30" → angolul "7:30 pm" (12 órás, am/pm); magyarul marad 24 órás.
    function displayTime(raw, lang) {
        if (lang !== "en") return raw;
        var m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim());
        if (!m) return raw;
        var h = Number(m[1]);
        var suffix = h >= 12 ? "pm" : "am";
        var h12 = h % 12;
        if (h12 === 0) h12 = 12;
        return h12 + ":" + m[2] + " " + suffix;
    }

    // Rekordmező nyelv szerint: angolul a *_en (ha van és nem üres),
    // különben a magyar alapmező. A felületi feliratok (hónapok, napok,
    // „Koncert”) nem innen jönnek — azok az I18N-ből.
    function locField(obj, key, lang) {
        if (!obj) return "";
        if (lang === "en") {
            var enVal = obj[key + "_en"];
            if (enVal != null && String(enVal).trim() !== "") return String(enVal);
        }
        var base = obj[key];
        return base != null ? String(base) : "";
    }

    // A cella dátumának nyelvi aria-szövege (dátum + napnév).
    function calDateLabel(d, wdIdx, lang) {
        var tt = I18N[lang];
        return lang === "en"
            ? tt.wdLong[wdIdx] + ", " + d.getDate() + " " + tt.months[d.getMonth()] + " " + d.getFullYear()
            : d.getFullYear() + ". " + tt.months[d.getMonth()] + " " + d.getDate() + "., " + tt.wdLong[wdIdx];
    }

    function pad2(n) { return (n < 10 ? "0" : "") + n; }

    function isoDate(d) {
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
    }

    function dkey(d) {
        return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    }

    function calToday() {
        var now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    // Egy nap a saját napja végéig (éjfélig) számít közelgőnek: a mai nap
    // mindig ide tartozik (dátumot tárolunk, nem időpontot). Ugyanez a határ
    // adja a naptár is-past állapotát és a mobil upcoming lista szűrését,
    // hogy a kettő soha ne térhessen el egymástól.
    function isUpcomingDay(date) {
        return dkey(date) >= dkey(calToday());
    }

    function addDays(d, n) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    }

    // A desktop naptár múlt-oldala (shift -1) N−1 héttel megy vissza (N = a
    // látható sorok száma; 1440×900-on 7 sor → 6 hét). A mobil lista ezért
    // ennél korábbi koncertet nem mutat: a mai hét hétfője előtt 6 hét a határ.
    // Ugyanaz a határ él mindkét nézeten (a múlt-cellák is-past / a lista
    // k-item--past jelölése).
    var PAST_LIST_WEEKS = 6;
    function pastListFloor() {
        return addDays(mondayOf(calToday()), -(PAST_LIST_WEEKS * 7));
    }

    function mondayOf(d) {
        var back = (d.getDay() + 6) % 7; // hétfő = 0
        return addDays(d, -back);
    }

    // "YYYY-MM-DD" → helyi dátum (soha nem new Date("YYYY-MM-DD")).
    function parseISO(value) {
        if (typeof value !== "string") return null;
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (!m) return null;
        var y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
        var d = new Date(y, mo - 1, da);
        if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
        return d;
    }

    // A naptár adatforrása: a koncertlista → dátum szerint rendezett rekordok
    // (parseISO, dkey kulcs) + a nap→koncert térkép. Ugyanaz az átalakítás fut
    // a kezdeti betöltéskor (concerts.json, illetve ?draft=1-nél a piszkozat) és
    // szerkesztés után (applyConcerts, inline-edit.js).
    function setConcertData(list) {
        var keys = {};
        var arr = [];
        (Array.isArray(list) ? list : []).forEach(function (item) {
            var d = item && parseISO(item.date);
            if (d) {
                keys[dkey(d)] = item;
                arr.push({ date: d, key: String(dkey(d)), item: item });
            }
        });
        arr.sort(function (a, b) { return a.date - b.date; });
        cal.concertKeys = keys;
        cal.concerts = arr;
    }

    // Üres állapot a /koncertek/ lapon: 0 koncertnél a .cal-empty sor a
    // naptár/lista fölött látszik. Betöltés közben (cal.loaded false) rejtve
    // marad, hogy ne villanjon. Visszaadja a sor mért magasságát (px).
    function syncCalEmpty(main) {
        if (!main) main = cal.main;
        if (!main || !main.isConnected) return 0;
        var el = main.querySelector(".cal-empty");
        if (!el) return 0;
        var empty = !!cal.loaded && (cal.concerts || []).length === 0;
        el.hidden = !empty;
        main.classList.toggle("is-cal-empty", empty);
        var h = empty ? (el.offsetHeight || 0) : 0;
        if (h > 0) main.style.setProperty("--cal-empty-h", h + "px");
        else main.style.removeProperty("--cal-empty-h");
        return h;
    }
    function calEmptyOffset(main) {
        var el = main && main.querySelector(".cal-empty");
        if (!el || el.hidden) return 0;
        return el.offsetHeight || 0;
    }

    // Szerkesztés után (Kilépés a /koncertek/ szerkesztő nézetéből): a naptár
    // adata a `state.model.koncertek`-ből, majd újrarajzolás. Ha a betöltés
    // közben futott le egy régebbi kérés, azt a dataVersion eldobja.
    function applyConcerts(sec) {
        cal.dataVersion = (cal.dataVersion || 0) + 1;
        cal.loading = false;
        cal.loaded = true;
        setConcertData(sec && Array.isArray(sec.concerts) ? sec.concerts : []);
        if (cal.main && cal.main.isConnected) rebuildCal();
    }

    function loadConcerts() {
        if (cal.loading || cal.loaded) return;
        cal.loading = true;
        var version = cal.dataVersion || 0;
        fetch("/concerts.json")
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .catch(function () { return null; })
            .then(function (data) {
                if ((cal.dataVersion || 0) !== version) return;
                var draft = draftSection("koncertek");
                if (!draft && (adminSessionState === true || isAdminLoggedIn())) {
                    draft = adminDraftSection("koncertek");
                }
                if (draft && Array.isArray(draft.concerts)) data = draft;
                var list = data && Array.isArray(data.concerts) ? data.concerts : [];
                setConcertData(list);
            })
            .catch(function () {
                if ((cal.dataVersion || 0) !== version) return;
                cal.concertKeys = {};
                cal.concerts = [];
            })
            .then(function () {
                if ((cal.dataVersion || 0) !== version) return;
                cal.loading = false;
                cal.loaded = true;
                if (cal.main && cal.main.isConnected) rebuildCal();
            });
    }

    function hasConcert(keys, d) {
        return !!keys && Object.prototype.hasOwnProperty.call(keys, dkey(d));
    }

    function calMeasure(main) {
        // Keskeny nézet: nem a naptár él, hanem a közelgő-lista.
        if (isNarrow()) return null;
        var colW = main.clientWidth / 7;
        // ≤960px: main display:none (keskeny képernyős jegyzet) → nincs mérhető
        // szélesség; ilyenkor nem építeni (0-val osztva N = Infinity lenne).
        if (!(colW > 0)) return null;
        var head = document.querySelector(".site-header");
        var headerH = head ? head.offsetHeight : 0;
        var avail = Math.max(1, window.innerHeight - headerH);
        // A sor pontosan olyan magas, mint egy fejléc-cella (headerH × rowH/colW = 1):
        // a cellák a fejléccel azonos magasságúak, a sorok száma
        // floor(avail / headerH) — kevesebb, levegősebb sor (1440×900: 7 sor,
        // 1440×1080: 9). A maradék alsó sáv a rács alatt marad (main magasabb
        // lesz), nem nyújtjuk szét a sorokat.
        var rowH = headerH;
        // A .cal-empty sor (0 koncertnél) helyet foglal a rács fölött: a
        // sorok száma a maradék magasságból jön, a <main> maga változatlan.
        var emptyH = calEmptyOffset(main);
        var gridAvail = Math.max(1, avail - emptyH);
        var N = Math.max(4, Math.floor(gridAvail / rowH));
        if (!isFinite(N)) return null;
        return { N: N, rowH: rowH, avail: avail, emptyH: emptyH, gridAvail: gridAvail };
    }

    function buildCalCells(N) {
        var lang = calLang();
        var t = I18N[lang];
        var today = calToday();
        var todayKey = dkey(today);
        var keys = cal.concertKeys || {};
        var startMon = mondayOf(today);
        cal.startMonday = startMon;

        var rowCount = 3 * N - 2;
        var frag = document.createDocumentFragment();

        for (var r = 0; r < rowCount; r++) {
            var k = r - (N - 1);
            var weekMon = addDays(startMon, k * 7);
            for (var c = 0; c < 7; c++) {
                var date = addDays(weekMon, c);
                var key = dkey(date);
                var isToday = key === todayKey;
                var isPast = !isUpcomingDay(date);
                var isMonthStart = date.getDate() === 1;
                var concertItem = keys ? keys[key] : null;
                var concert = !!concertItem;

                var cell = document.createElement("div");
                cell.className = "cal-cell";
                cell.setAttribute("data-date", isoDate(date));
                if (isPast) cell.classList.add("is-past");
                if (isToday) cell.classList.add("is-today");
                if (isToday || isMonthStart) cell.classList.add("is-month-start");
                if (isMonthStart) cell.classList.add("cal-fom");
                if (concert) cell.classList.add("is-concert");

                var num = document.createElement("time");
                num.className = "cal-num";
                num.setAttribute("datetime", isoDate(date));
                num.textContent = String(date.getDate());
                cell.appendChild(num);

                // Mai nap jelölő: „ma” / „today” — csendes, dőlt kis címke a
                // nap száma és a hónapnév között (a cella aria-labelje adja a
                // teljes dátumot, a jelölő képernyőolvasónak rejtett).
                if (isToday) {
                    var mark = document.createElement("span");
                    mark.className = "cal-today";
                    mark.setAttribute("aria-hidden", "true");
                    mark.setAttribute("data-hu", I18N.hu.today);
                    mark.setAttribute("data-en", I18N.en.today);
                    mark.textContent = t.today;
                    cell.appendChild(mark);
                }

                if (isToday || isMonthStart) {
                    var mon = document.createElement("span");
                    mon.className = "cal-mon";
                    mon.setAttribute("data-month", String(date.getMonth()));
                    mon.setAttribute("data-full-hu", I18N.hu.months[date.getMonth()]);
                    mon.setAttribute("data-abbr-hu", I18N.hu.monthsAbbr[date.getMonth()]);
                    mon.setAttribute("data-full", t.months[date.getMonth()]);
                    mon.setAttribute("data-abbr", t.monthsAbbr[date.getMonth()]);
                    mon.textContent = t.months[date.getMonth()];
                    cell.appendChild(mon);
                }

                var wd = document.createElement("span");
                wd.className = "cal-wd";
                wd.setAttribute("aria-hidden", "true");
                wd.setAttribute("data-hu", I18N.hu.wdShort[c]);
                wd.setAttribute("data-en", I18N.en.wdShort[c]);
                wd.setAttribute("data-wd", String(c));
                wd.textContent = t.wdShort[c];
                cell.appendChild(wd);

                var labelHu = calDateLabel(date, c, "hu");
                var labelEn = calDateLabel(date, c, "en");

                if (concert) {
                    var cTime = (concertItem && concertItem.time != null) ? String(concertItem.time).trim() : "";
                    var calEvent = document.createElement("div");
                    // Az idő a tulipántól balra, abszolúton, jobbra igazítva áll
                    // (a CSS), így a tulipán x-e HU-ban és EN-ben azonos marad;
                    // a nyelvváltáskor csak az idő morphol a helyén.
                    calEvent.className = "cal-event";
                    if (cTime) {
                        var timeEl = document.createElement("span");
                        timeEl.className = "cal-time";
                        timeEl.setAttribute("data-hu", displayTime(cTime, "hu"));
                        timeEl.setAttribute("data-en", displayTime(cTime, "en"));
                        timeEl.textContent = displayTime(cTime, lang);
                        calEvent.appendChild(timeEl);
                    }
                    var tulipBtn = document.createElement("button");
                    tulipBtn.type = "button";
                    tulipBtn.className = "cal-tulip-btn";
                    tulipBtn.setAttribute("data-concert-date", isoDate(date));
                    var cTitleHu = locField(concertItem, "title", "hu");
                    var cTitleEn = locField(concertItem, "title", "en");
                    var ariaHu = "Koncert" + (cTitleHu ? ": " + cTitleHu : "") +
                        (cTime ? ", " + displayTime(cTime, "hu") : "") + " — " + labelHu;
                    var ariaEn = "Concert" + (cTitleEn ? ": " + cTitleEn : "") +
                        (cTime ? ", " + displayTime(cTime, "en") : "") + " — " + labelEn;
                    tulipBtn.setAttribute("data-hu-aria-label", ariaHu);
                    tulipBtn.setAttribute("data-en-aria-label", ariaEn);
                    tulipBtn.setAttribute("aria-label", lang === "en" ? ariaEn : ariaHu);
                    var tulip = document.createElementNS(SVG_NS, "svg");
                    tulip.setAttribute("class", "cal-tulip");
                    tulip.setAttribute("viewBox", "0 0 100 100");
                    tulip.setAttribute("aria-hidden", "true");
                    tulip.setAttribute("focusable", "false");
                    var use = document.createElementNS(SVG_NS, "use");
                    use.setAttribute("href", "#m-tulip");
                    tulip.appendChild(use);
                    tulipBtn.appendChild(tulip);
                    calEvent.appendChild(tulipBtn);
                    cell.appendChild(calEvent);
                }

                var cellAriaHu = labelHu + (concert ? ", " + I18N.hu.concert : "");
                var cellAriaEn = labelEn + (concert ? ", " + I18N.en.concert : "");
                cell.setAttribute("aria-label", lang === "en" ? cellAriaEn : cellAriaHu);
                cell.setAttribute("data-hu-aria-label", cellAriaHu);
                cell.setAttribute("data-en-aria-label", cellAriaEn);
                if (isToday) cell.setAttribute("aria-current", "date");

                frag.appendChild(cell);
            }
        }
        cal.rowsEl.replaceChildren(frag);
        calPlaceWeekdays();
    }

    // Hosszú hónapnév (szeptember, február…) mellett a naprövidítés nem fér el
    // a sorban: a .cal-wd a cella jobb széléhez van tűzve (abszolút, jobbról
    // var(--cell-x)), ezért a dátum sorától NEM vesz el helyet — a hónapnév
    // pedig .cal-mon flex: 0 1 auto, és a flex-sor a rendelkezésre álló
    // szélességig zsugorítja a hónapnevet, amíg a .cal-wd alapból (statikus
    // flex-tagként) mellette ül. A helyes kérdés: a hónapnév (a szám után)
    // természetes szélessége belefér-e a cella jobb paddingjával levágott
    // sávba? A .cal-wd saját jobb paddingját (--cell-x) nem a szöveg mérete
    // adja, és a friss cellán a layout még nem mérhető, ezért a .cal-wd a
    // sorban statikus, a valódi helyét a jobb szélig mérjük: a szám + hónap
    // jobb széle <= a cella jobb széle mínusz a nap jelölés sávja (2 × --cell-x
    // fél helyett a --cell-x-en). Legbiztosabb: a hónap jobb széle + a nap
    // rövidítés természetes szélessége + jobb padding <= a cella szélessége.
    // Ehhez az abszolút helyzetű .cal-wd a soron KÍVÜL van, a szélessége a
    // cal-wd--low nélküli (statikus) állapotban olvasható. A friss cellán a
    // padding-es abszolút elem mérete még a :hover/szín nélkül is pontos.
    function calPlaceWeekdays() {
        var cells = cal.rowsEl.querySelectorAll(".cal-cell");
        for (var i = 0; i < cells.length; i++) {
            var cell = cells[i];
            var num = cell.querySelector(".cal-num");
            var wd = cell.querySelector(".cal-wd");
            if (!num || !wd) continue;
            cell.classList.remove("cal-wd--low");
            var mon = cell.querySelector(".cal-mon");
            // 1) dinamikus hónapnév: ha a teljes név mellett nem fér el a
            //    naprövidítés a sorban, előbb rövidített hónapra váltunk.
            if (mon) {
                mon.classList.remove("is-abbr");
                mon.textContent = mon.getAttribute("data-full");
                var right = mon.getBoundingClientRect().right;
                var cr1 = cell.getBoundingClientRect();
                var room1 = cr1.right - right;
                var wdW1 = wd.getBoundingClientRect().width;
                var padR1 = parseFloat(getComputedStyle(wd).paddingRight) || 0;
                if (wdW1 + padR1 > room1 + 0.5) {
                    var abbr = mon.getAttribute("data-abbr");
                    if (abbr) {
                        mon.textContent = abbr;
                        mon.classList.add("is-abbr");
                    }
                }
                right = mon.getBoundingClientRect().right;
            } else {
                right = num.getBoundingClientRect().right;
            }
            // 2) ha még a rövidített hónap mellett sem fér: a nap jelölése
            //    a cella jobb szélére, a tulipán vonalára kerül (cal-wd--low).
            var cr = cell.getBoundingClientRect();
            var room = cr.right - right;
            var wdW = wd.getBoundingClientRect().width;
            var padR = parseFloat(getComputedStyle(wd).paddingRight) || 0;
            cell.classList.toggle("cal-wd--low", wdW + padR > room + 0.5);
        }
    }

    function applyShiftTransform(animate) {
        var rows = cal.rowsEl;
        if (!rows) return;
        var offset = (cal.shift * (cal.N - 1) + (cal.N - 1)) * cal.rowH;
        if (animate) {
            // A shift-lépés SOHA nem fut futó sor-transition közben (a
            // busy-ablak a transition hossza + ráhagyás, és a transitionend
            // korábban is feloldhatja — lásd requestShiftStep). Ezért itt a
            // sima CSS-transition a jó út: nincs getAnimations/getComputedStyle
            // a kerék-útban, és nincs fékező-visszafordító WAAPI-animáció,
            // ami eltérő görbét adna, mint a fejléc-vezérlők 420ms-es morphja.
            rows.style.transform = "translateY(" + (-offset) + "px)";
        } else {
            rows.style.transition = "none";
            rows.style.transform = "translateY(" + (-offset) + "px)";
            void rows.offsetWidth;
            rows.style.transition = "";
        }
        markCalLastRow();
    }

    // Az alsó látható sor 7 cellája kapja a .cal-last-row osztályt; a
    // vízszintes alsó vonal eltűnik, a függőlegeseket a .cal-fade rajzolja
    // 100% → 0% halványítással a site aljáig.
    function markCalLastRow() {
        if (!cal.rowsEl || !cal.N) return;
        var bottomRow = 2 * (cal.N - 1) + cal.shift * (cal.N - 1);
        var start = bottomRow * 7;
        var topRow = (cal.N - 1) + cal.shift * (cal.N - 1);
        var firstVisible = topRow * 7;
        var visibleEnd = firstVisible + cal.N * 7;
        var cells = cal.rowsEl.children;
        for (var i = 0; i < cells.length; i++) {
            cells[i].classList.toggle("cal-last-row", i >= start && i < start + 7);
            var tb = cells[i].querySelector(".cal-tulip-btn");
            if (tb) tb.tabIndex = (i >= firstVisible && i < visibleEnd) ? 0 : -1;
        }
    }

    // Oszlopválasztás: a hétfő–csütörtök (A–D) jelöltek közül a bal szélső,
    // különben a péntek–vasárnap (E–G) jelöltek közül a jobb szélső.
    function pickCalColumn(cols) {
        var left = null, right = null;
        for (var i = 0; i < cols.length; i++) {
            var c = cols[i];
            if (c <= 3) {
                if (left === null || c < left) left = c;
            } else if (right === null || c > right) {
                right = c;
            }
        }
        return left !== null ? left : right;
    }

    function bookedColumns(keys, weekMon) {
        var out = [];
        for (var c = 0; c < 7; c++) out.push(hasConcert(keys, addDays(weekMon, c)));
        return out;
    }

    // „Korábbi koncertek” gomb helye a látható legfelső hét (topMon) szerint.
    function computeUpPlacement(topMon) {
        var keys = cal.concertKeys || {};
        var today = calToday();
        var todayKey = dkey(today);
        var w1 = bookedColumns(keys, topMon);
        var w2 = bookedColumns(keys, addDays(topMon, 7));
        var c, cols = [];

        // 1. Olyan oszlop, ahol sem az 1., sem a 2. hét cellája nem koncertes.
        for (c = 0; c < 7; c++) if (!w1[c] && !w2[c]) cols.push(c);
        if (cols.length) {
            return { col: pickCalColumn(cols) + 1, row: 1, span: 2, square: true };
        }

        // 2. Szabad oszlop a legfelső héten (fél cella, 1. sor).
        cols = [];
        for (c = 0; c < 7; c++) if (!w1[c]) cols.push(c);
        if (cols.length) {
            return { col: pickCalColumn(cols) + 1, row: 1, span: 1, square: false };
        }

        // 3. Minden nap foglalt: van-e a mai napnál korábbi koncert a héten.
        cols = [];
        for (c = 0; c < 7; c++) {
            if (w1[c] && dkey(addDays(topMon, c)) < todayKey) cols.push(c);
        }
        if (cols.length) {
            return { col: pickCalColumn(cols) + 1, row: 1, span: 1, square: false };
        }

        // 4. A 2. hét szabad oszlopa.
        cols = [];
        for (c = 0; c < 7; c++) if (!w2[c]) cols.push(c);
        if (cols.length) {
            return { col: pickCalColumn(cols) + 1, row: 2, span: 1, square: false };
        }

        // 5. Mindkét hét tele van: a fejléc Ház-celláját kettéosztjuk — felső
        //    fele a Ház (vanilla alapon), alsó fele a Korábbi koncertek nyíl.
        //    Egyetlen tulipán sem tűnik el.
        return { col: 1, row: 1, span: 1, square: false, inHeader: true };
    }

    function computeDownPlacement() {
        var N = cal.N;
        if (N >= 2) return { col: 7, row: N - 1, span: 2, square: true };
        return { col: 7, row: N, span: 1, square: false };
    }

    function makeCalButton(dir, place) {
        var lang = calLang();
        var t = I18N[lang];
        var en = I18N.en;
        var hu = I18N.hu;
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cal-btn cal-btn--" + dir + (place.square ? " cal-btn--sq" : " cal-btn--half");
        if (place.inHeader) btn.classList.add("cal-btn--head");
        // A bal oldali rács-vonal a gomb bal szélén: csak ha nem az
        // első oszlopban ül (a lap bal szélén nincs vonal).
        if (place.col > 1) btn.classList.add("cal-btn--line-l");
        btn.style.gridColumn = String(place.col);
        btn.style.gridRow = place.row + " / span " + place.span;

        var ariaKey = dir === "up" ? "pastAria" : "nextAria";
        btn.setAttribute("aria-label", t[ariaKey]);
        btn.setAttribute("data-hu-aria-label", hu[ariaKey]);
        btn.setAttribute("data-en-aria-label", en[ariaKey]);

        var text = document.createElement("span");
        text.className = "cal-btn-half cal-btn-text";
        text.setAttribute("data-hu", hu[dir === "up" ? "past" : "next"]);
        text.setAttribute("data-en", en[dir === "up" ? "past" : "next"]);
        text.textContent = t[dir === "up" ? "past" : "next"];
        // A szöveg-fél mindig a DOM-ban marad (half/head gombon rejtve): a
        // típusváltás így csak osztály/hidden váltás, nincs DOM-csere.
        if (!place.square) text.hidden = true;
        btn.appendChild(text);

        var arrow = document.createElement("span");
        arrow.className = place.square ? "cal-btn-half cal-btn-arrow" : "cal-btn-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
            '<path d="' + (dir === "up" ? ARROW_UP : ARROW_DOWN) + '"/></svg>';
        btn.appendChild(arrow);
        return btn;
    }

    function renderCalControls(animated) {
        var doAnim = animated !== false;
        var controls = cal.controlsEl;
        if (!controls) return;
        var upPlace = null;
        if (cal.shift > -1) {
            var topMon = addDays(cal.startMonday, cal.shift * (cal.N - 1) * 7);
            upPlace = computeUpPlacement(topMon);
        }
        var downPlace = cal.shift < 1 ? computeDownPlacement() : null;
        var inHeader = !!(upPlace && upPlace.inHeader);
        var wasHead = !!cal.head;

        var oldUp = controls.querySelector(".cal-btn--up:not(.cal-btn--ghost)");
        var oldDown = controls.querySelector(".cal-btn--down:not(.cal-btn--ghost)");
        if (!doAnim) {
            var staleGhosts = controls.querySelectorAll(".cal-btn--ghost");
            for (var sg = staleGhosts.length - 1; sg >= 0; sg--) staleGhosts[sg].remove();
        }
        var prevShift = controls.dataset.calShift;
        // A gombot NEM cseréljük le: a régi elem a helyén marad és animál a
        // saját helyéről az új helyére (a sor-shift 420ms-es görgetéséhez
        // igazítva) — nem ugrik a fejlécbe. Csak a class/pozíció frissül.
        var up = oldUp || (upPlace ? makeCalButton("up", upPlace) : null);
        var down = oldDown || (downPlace ? makeCalButton("down", downPlace) : null);
        if (up && !oldUp) controls.appendChild(up);
        if (down && !oldDown) controls.appendChild(down);

        var headBtn = document.querySelector(".site-header .home-btn");
        // A split-morph (a fejléc-cellába kerülő fel-gomb) csak akkor animál,
        // ha a split-állapot VÁLTOZIK (be vagy ki) és a gomb a helyén maradt
        // (a kezdeti felépítés / resize / nyelvváltás nem animál).
        cal.head = inHeader;

        var canAnim = doAnim && oldUp === up && controls.dataset.calShift !== undefined;
        var splitChange = wasHead !== inHeader;
        if (headBtn) headBtn.classList.toggle("is-split", inHeader);

        var exiting = !!(splitChange && !inHeader && canAnim && up);
        if (!exiting) stopArrowAnim();

        // A Korábbi gomb a múlt-oldalra lépve a sorokkal együtt, ugyanazzal a
        // 420ms-es görbével csúszik ki (lefelé) és fakul el, majd eltűnik;
        // visszatérve alulról csúszik be ugyanígy. A fejléc-split morph útja
        // érintetlen marad (wasHead esetén marad az azonnali csere).
        var addUpNew = !!(up && !oldUp && upPlace);
        var slideInUp = addUpNew && doAnim && !prefersReducedMotion() && !inHeader && prevShift === "-1";
        if (up && !oldUp) {
            // Új fel-gombnál a korábbi (kicsúszó) ghost ne maradjon a
            // DOM-ban/egymáson: a rajta futó kilépő animáció végét a
            // slideCalButtonOut done-ja amúgy is leválasztja, itt azonnal.
            var ghostUps = controls.querySelectorAll(".cal-btn--up.cal-btn--ghost");
            for (var gu = ghostUps.length - 1; gu >= 0; gu--) ghostUps[gu].remove();
        }
        if (oldUp && !upPlace) {
            if (canAnim && !prefersReducedMotion() && !wasHead) slideCalButtonOut(oldUp);
            else oldUp.remove();
            if (!inHeader && !splitChange) {
                cal.splitP = 0;
                cal.splitV = 0;
                resetSplitMorph();
            }
        }
        if (oldDown && !downPlace) oldDown.remove();

        if (up && upPlace) {
            if (splitChange && inHeader && canAnim && headBtn) {
                // BE: a gombot nem FLIP-eljük — a fekete mező a négyzet nyíl-
                // felének helyéről indul (2H..3H) és a fejléc-cellába nő.
                if (up.getAnimations) {
                    up.getAnimations().forEach(function (a) {
                        if (a.transitionProperty) return;
                        try { a.cancel(); } catch (err) { /* ignore */ }
                    });
                }
                ensureButtonShape(up, "up", upPlace);
                placeButtonClasses(up, "up", upPlace);
                runSplitAnim(up, headBtn, cal.splitV, 1);
            } else if (splitChange && !inHeader && canAnim) {
                // KI: a gomb vissza-FLIP-el a rácsba, a Ház-cella a teljes
                // magasságára nyílik vissza (a --home-pb 0-ig), és a nyíl-fél
                // saját maga is a fejléc mezőjéből a négyzetbe csúszik.
                headBtn.classList.remove("is-split");
                var H0 = calHeaderH();
                var startTop = parseFloat(getComputedStyle(up).getPropertyValue("--ink-top"));
                var startH = parseFloat(getComputedStyle(up).getPropertyValue("--ink-h"));
                if (!isFinite(startTop)) startTop = 2 * H0 / 3;
                if (!isFinite(startH)) startH = H0 / 3;
                headBtn.style.setProperty("--home-pb", splitState(cal.splitV, H0).pb + "px");
                up.style.removeProperty("--ink-top");
                up.style.removeProperty("--ink-h");
                moveCalButton(up, "up", upPlace, true);
                animateArrowExit(up, startTop, startH);
                runSplitAnim(null, headBtn, cal.splitV, 0);
            } else {
                moveCalButton(up, "up", upPlace, canAnim);
                if (inHeader) {
                    if (splitChange || !doAnim) {
                        cal.splitP = 1;
                        cal.splitV = 1;
                        resetSplitMorph();
                    } else if (!cal.splitRaf) {
                        cal.splitP = 1;
                        cal.splitV = 1;
                        clearSplitVars(up, headBtn);
                    }
                } else {
                    // Nem split-oldal: a cél-állapot határozottan "nincs
                    // split" — minden félbeszakadt morph/maradék változó
                    // (--ink-top/--ink-h/--home-pb) törlődik.
                    cal.splitP = 0;
                    cal.splitV = 0;
                    resetSplitMorph();
                }
            }
        }
        if (slideInUp && up) slideCalButtonIn(up);
        if (down && downPlace) moveCalButton(down, "down", downPlace, canAnim);
        controls.dataset.calShift = String(cal.shift);
    }

    // A Korábbi gomb ki-/be-csúszása a sorok 420ms-es görbéjével és
    // ugyanakkora úttal: a sorok egy lépésnél (N-1)·rowH-t tesznek meg, a
    // gomb a saját sorával együtt csúszik (kifelé lefelé, befelé alulról).
    function calSlideDistance() {
        return (cal.N - 1) * cal.rowH;
    }
    function slideCalButtonOut(btn) {
        var dist = calSlideDistance();
        btn.classList.add("cal-btn--ghost");
        btn.setAttribute("aria-hidden", "true");
        btn.tabIndex = -1;
        if (btn.getAnimations) {
            btn.getAnimations().forEach(function (a) { try { a.cancel(); } catch (err) {} });
        }
        var anim = btn.animate([
            { transform: "translateY(0)", opacity: 1 },
            { transform: "translateY(" + dist + "px)", opacity: 0 }
        ], { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
        var done = function () {
            if (btn.parentNode) btn.parentNode.removeChild(btn);
        };
        if (anim.finished && anim.finished.then) anim.finished.then(done, done);
        else anim.onfinish = done;
    }
    function slideCalButtonIn(btn) {
        var dist = calSlideDistance();
        if (btn.getAnimations) {
            btn.getAnimations().forEach(function (a) { try { a.cancel(); } catch (err) {} });
        }
        var anim = btn.animate([
            { transform: "translateY(" + dist + "px)", opacity: 0 },
            { transform: "translateY(0)", opacity: 1 }
        ], { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        anim.onfinish = function () { try { anim.cancel(); } catch (err) {} };
    }

    // Gomb pozíció + (ha kell) FLIP animáció a régi és az új helye között.
    // A sor-shift 420ms-es, cubic-bezier(0.22, 1, 0.36, 1) — a gomb ugyan-
    // annyi idő alatt csúszik a régi cellájából az újba (pl. a szemét-
    // mezőből a fejléc-cellába), nem vágásra jelenik meg máshol.
    function placeButtonClasses(btn, dir, place) {
        btn.className = "cal-btn cal-btn--" + dir + (place.square ? " cal-btn--sq" : " cal-btn--half");
        if (place.inHeader) btn.classList.add("cal-btn--head");
        if (place.col > 1) btn.classList.add("cal-btn--line-l");
        btn.style.gridColumn = String(place.col);
        btn.style.gridRow = place.row + " / span " + place.span;
    }

    // ha a gomb tartalma típusvált (sq <-> half), a fél-elemek nem illenek:
    // a szöveg-fél megjelenik/elrejtődik (a nyíl-elem marad, lásd lent).
    // A gomb tartalmát NEM építjük újra (nincs innerHTML csere, nincs elem-
    // be-/kivétel): a nyíl-elem (és az SVG-je) a helyén marad, csak az
    // osztálya vált; a szöveg-fél hidden-t kap/buklik. A split-be lépés így
    // nem "tölti újra" a gombot — tiszta CSS geometria-váltás.
    function ensureButtonShape(btn, dir, place) {
        var wantSq = !!place.square;
        var isSq = btn.classList.contains("cal-btn--sq");
        if (wantSq === isSq) return;
        var lang = calLang();
        var t = I18N[lang];
        var ariaKey = dir === "up" ? "pastAria" : "nextAria";
        btn.setAttribute("aria-label", t[ariaKey]);
        btn.setAttribute("data-hu-aria-label", I18N.hu[ariaKey]);
        btn.setAttribute("data-en-aria-label", I18N.en[ariaKey]);
        var text = btn.querySelector(".cal-btn-text");
        var arrow = btn.querySelector(".cal-btn-arrow");
        if (!text) {
            text = document.createElement("span");
            text.className = "cal-btn-half cal-btn-text";
            text.setAttribute("data-hu", I18N.hu[dir === "up" ? "past" : "next"]);
            text.setAttribute("data-en", I18N.en[dir === "up" ? "past" : "next"]);
            text.textContent = t[dir === "up" ? "past" : "next"];
            btn.insertBefore(text, arrow || null);
        } else if (wantSq && text.textContent !== t[dir === "up" ? "past" : "next"]) {
            text.textContent = t[dir === "up" ? "past" : "next"];
        }
        text.hidden = !wantSq;
        if (!arrow) {
            arrow = document.createElement("span");
            arrow.setAttribute("aria-hidden", "true");
            arrow.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' +
                (dir === "up" ? ARROW_UP : ARROW_DOWN) + '"/></svg>';
            btn.appendChild(arrow);
        }
        arrow.className = wantSq ? "cal-btn-half cal-btn-arrow" : "cal-btn-arrow";
    }

    function moveCalButton(btn, dir, place, animated) {
        ensureButtonShape(btn, dir, place);
        if (!animated || prefersReducedMotion()) {
            placeButtonClasses(btn, dir, place);
            return;
        }
        var first = btn.getBoundingClientRect();
        if (btn.getAnimations) {
            btn.getAnimations().forEach(function (a) {
                if (a.transitionProperty) return; // CSS-transition maradjon
                try { a.cancel(); } catch (err) { /* ignore */ }
            });
        }
        placeButtonClasses(btn, dir, place);
        var last = btn.getBoundingClientRect();
        var dx = first.left - last.left;
        var dy = first.top - last.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        btn.animate(
            [{ transform: "translate(" + dx + "px, " + dy + "px)" }, { transform: "translate(0, 0)" }],
            { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
    }

    // ── Split-morph (a fejléc-cellába kerülő fel-gomb) ──────────────────────
    // András geometriája (1440×900: H = 108):
    //   A ház-ikon MÉRETE nem változik (30px) — csak a Ház-cella magassága.
    //   1. fázis: a fekete nyíl-mező TETEJE feljön a Ház-cella aljáig. A mező
    //      a rács-beli négyzet nyíl-feléből indul (2H..3H = 216..324), a teteje
    //      a Ház aljára ér (H..2H = 108..216) — a Ház még teljes (108).
    //   2. fázis: a két magasság EGYÜTT záródik, a közös él (Ház alja = a mező
    //      teteje) végig összekötve: Ház 108→H/2 (54), a mező 108→H/3 (36).
    //   Vége: Ház 0..54 (ikon 30px, közepe 27), mező 54..90 (nyíl közepe 72),
    //   a 90..108 sáv a fejléc band színe.
    // A mozgást rAF-os idősor adja: a --ink-top / --ink-h a gombon, a
    // --home-pb a Ház-cellán; a görbe a sor-shift görbéje (cubic-bezier(0.22, 1,
    // 0.36, 1)). Az állapot egyetlen s ∈ [0..1] skalár (0 = nincs split,
    // 1 = kész split) — re-entráns: a félbeszakadt morph a jelenlegi s-ből
    // indul tovább.
    // A morph és a sor-shift EGYÜTT futnak: pontosan a .cal-rows 420ms-es
    // transition-jével (transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)) —
    // ugyanakkor érnek véget, ugyanakkor indulnak.
    var SHIFT_DUR = 420;
    var SHIFT_EASE = [0.22, 1, 0.36, 1];
    // a két fázis határa az ív MENTÉN (nem az idő mentén): eddig a mező teteje
    // ér fel a Ház aljáig (2H→H), utána záródik a Ház a felére és a mező a
    // harmadára. Így a mozgás a fázisváltáskor NEM áll meg.
    var SPLIT_HA = 0.5;

    function calHeaderH() {
        var head = document.querySelector(".site-header");
        return head ? head.offsetHeight : 108;
    }

    function splitBezier(p, x1, y1, x2, y2) {
        function bx(t) { return 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t; }
        function by(t) { return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t; }
        if (p <= 0) return 0;
        if (p >= 1) return 1;
        var lo = 0, hi = 1, mid = p;
        for (var i = 0; i < 20; i++) {
            mid = (lo + hi) / 2;
            if (bx(mid) < p) lo = mid; else hi = mid;
        }
        return by(mid);
    }

    // v (0..1, a sor-shift görbéjének már kiszámolt értéke) → a mozgó értékek.
    // A görbe a sor-shifté (0.22, 1, 0.36, 1), egyetlen folytonos ív: a mozgás
    // SOHA nem áll meg (nincs fázis-határi szünet).
    //   1. fázis (az ív első fele): a fekete mező teteje 2H → H (a Ház aljáig),
    //      magassága H, a Ház még H.
    //   2. fázis (az ív második fele): a Ház a FELÉRE záródik (pb 0 → H/2) és
    //      a mező a HARMADÁRA (inkH H → H/3). A mező teteje végig a Ház
    //      aljához kötött (inkTop === H − pb): a közös él együtt mozog.
    //      A mező alja = inkTop + inkH; a végén 54 + 36 = 90 (a Ház alja 54,
    //      a mező 54..90, alatta 18px band a fejléc aljáig).
    //   VÉGÁLLAPOT (v=1): Ház 0..H/2 (0..54), mező H/2..H/2+H/3 (54..90).
    function splitState(v, H) {
        if (v < 0) v = 0;
        if (v > 1) v = 1;
        // Egyetlen folytonos ív, nincs törés: a fekete mező a rács-beli
        // négyzet nyíl-feléből indul (2H..3H = a régi nyíl-fél helye) és a
        // fejléc aljára záródik (2H/3..H); a Ház krémsávja H → 2H/3
        // záródik, így az ikon a LÁTHATÓ krémsáv közepén (H/3 = 36) áll be.
        var inkTop = 2 * H - (4 * H / 3) * v;
        var inkH = H - (2 * H / 3) * v;
        var pb = (H / 3) * v;
        return { inkTop: inkTop, inkH: inkH, pb: pb };
    }

    function applySplitState(up, headBtn, st) {
        if (up) {
            up.style.setProperty("--ink-top", st.inkTop + "px");
            up.style.setProperty("--ink-h", st.inkH + "px");
        }
        if (headBtn) headBtn.style.setProperty("--home-pb", st.pb + "px");
    }

    function clearSplitVars(up, headBtn) {
        if (up) {
            up.style.removeProperty("--ink-top");
            up.style.removeProperty("--ink-h");
        }
        if (headBtn) headBtn.style.removeProperty("--home-pb");
    }

    function stopSplitAnim() {
        if (cal.splitRaf) {
            cancelAnimationFrame(cal.splitRaf);
            cal.splitRaf = 0;
        }
    }

    // A split-ből kilépő nyíl saját csúszása: a gomb doboza FLIP-el a
    // fejlécből a rácsba, a nyíl-fél pedig a fejléc fekete mezőjéből
    // (relatív 2H/3..H) a négyzet nyíl-felébe (relatív H..2H) nő/csúszik —
    // ugyanazzal a 420ms-es ívvel, mint a doboz és a sorok.
    function stopArrowAnim() {
        if (cal.arrowRaf) {
            cancelAnimationFrame(cal.arrowRaf);
            cal.arrowRaf = 0;
        }
        if (cal.arrowEl) {
            cal.arrowEl.style.top = "";
            cal.arrowEl.style.height = "";
            cal.arrowEl.style.bottom = "";
            cal.arrowEl = null;
        }
    }

    function animateArrowExit(btn, startTop, startH) {
        var arrow = btn.querySelector(".cal-btn-arrow");
        if (!arrow) return;
        var H = calHeaderH();
        if (prefersReducedMotion()) return;
        if (!isFinite(startTop)) startTop = 2 * H / 3;
        if (!isFinite(startH)) startH = H / 3;
        stopArrowAnim();
        cal.arrowEl = arrow;
        // kezdőállapot: az aktuális split-mező (fékkel félbeszakított morph
        // esetén nem a végállapot, hanem ahol épp tart)
        arrow.style.top = startTop + "px";
        arrow.style.height = startH + "px";
        arrow.style.bottom = "auto";
        var dur = SHIFT_DUR;
        // Az első képkocka idejétől számolunk: a CSS-transition is a stílus-
        // újraszámolás első képkockájában indul, így a morph a sorokkal
        // pontosan egy képkockáról indul (nem egy fél képkockával előbb).
        var t0 = 0;
        function step(now) {
            if (!t0) t0 = now;
            var q = Math.max(0, Math.min(1, (now - t0) / dur));
            var e = splitBezier(q, SHIFT_EASE[0], SHIFT_EASE[1], SHIFT_EASE[2], SHIFT_EASE[3]);
            arrow.style.top = (startTop + (H - startTop) * e) + "px";
            arrow.style.height = (startH + (H - startH) * e) + "px";
            if (q < 1) {
                cal.arrowRaf = requestAnimationFrame(step);
            } else {
                cal.arrowRaf = 0;
                cal.arrowEl = null;
                arrow.style.top = "";
                arrow.style.height = "";
                arrow.style.bottom = "";
            }
        }
        cal.arrowRaf = requestAnimationFrame(step);
    }

    // fromS → target (0 vagy 1): a sor-shift görbéjével (SHIFT_EASE), a sor-shift
    // hosszával (SHIFT_DUR). A görbét a DOM-ból olvassuk, hogy a morph és a sor
    // PONTOSAN együtt érjen véget: az időt a cal-rows transform-transition-je
    // adja. (A megengedett görbék: a sor-shift íve — ha a CSS változik, itt is
    // kövessük.)
    function runSplitAnim(up, headBtn, fromS, target) {
        stopSplitAnim();
        var H = calHeaderH();
        var dist = Math.abs(target - fromS);
        if (dist < 0.001 || prefersReducedMotion()) {
            cal.splitP = target;
            cal.splitV = target;
            // A CSS alapérték (is-split mellett a --ink-top/--ink-h/--home-pb
            // nélkül) pontosan a végállapot: nincs maradék inline változó.
            clearSplitVars(up, headBtn);
            return;
        }
        applySplitState(up, headBtn, splitState(fromS, H));   // nincs villanás
        // A morph hossza MINDIG a sor-shift 420ms-e (nem dist-arányos):
        // félbeszakítás után a sorok a teljes 420ms-es görbével mennek a
        // cél felé, és a morph ugyanezzel az ívvel, ugyanebből az időből
        // indulva halad — így a fejléc-állapot időben együtt mozog a sorokkal.
        var dur = SHIFT_DUR;
        var t0 = 0;
        var dir = target > fromS ? 1 : -1;
        function step(now) {
            if (!t0) t0 = now;
            var q = Math.max(0, Math.min(1, (now - t0) / dur));
            var e = splitBezier(q, SHIFT_EASE[0], SHIFT_EASE[1], SHIFT_EASE[2], SHIFT_EASE[3]);
            var v = fromS + dir * dist * e;   // az ív menti haladás (0..1)
            cal.splitP = q;                   // időbeli haladás
            cal.splitV = v;                   // ív menti állapot (re-entráláshoz)
            applySplitState(up, headBtn, splitState(v, H));
            if (q < 1) {
                cal.splitRaf = requestAnimationFrame(step);
            } else {
                cal.splitRaf = 0;
                cal.splitP = target;           // a következő morph innen indul
                cal.splitV = target;
                clearSplitVars(up, headBtn);   // a CSS alapérték = a végállapot
            }
        }
        cal.splitRaf = requestAnimationFrame(step);
    }

    // A morph animáció nélkül áll be a végállapotba (rebuild / nyelvváltás).
    function resetSplitMorph() {
        stopSplitAnim();
        stopArrowAnim();
        var headBtn = document.querySelector(".site-header .home-btn");
        var up = cal.controlsEl ? cal.controlsEl.querySelector(".cal-btn--up:not(.cal-btn--ghost)") : null;
        clearSplitVars(up, headBtn);
    }

    // A Ház gomb (a fejléc első cellája) egyébként a lap tetejére visz; a
    // megosztott fejléc-helyzetben a felső fele marad Ház, az alsó a nyíl.
    (function () {
        var homeBtn = document.querySelector(".site-header .home-btn");
        if (!homeBtn) return;
        homeBtn.addEventListener("click", function (event) {
            if (!homeBtn.classList.contains("is-split")) return;
            var r = homeBtn.getBoundingClientRect();
            if (event.clientY < r.top + r.height / 2) return;
            event.preventDefault();
            event.stopPropagation();
            if (cal.shift > -1 && cal.main && cal.main.isConnected) {
                requestShiftStep(-1);
            }
        }, true);
    })();

    // ── Keskeny nézet (/koncertek/): közelgő koncertek listája ──────────
    var K_MONTH_PROBE = null;

    function upcomingMonthLabel(d, lang, narrowMon, todayYear) {
        var t = I18N[lang];
        var m = d.getMonth();
        var label = narrowMon ? t.monthsAbbr[m] : t.months[m];
        if (d.getFullYear() !== todayYear) {
            label = lang === "en" ? (label + " " + d.getFullYear())
                                  : (d.getFullYear() + ". " + t.monthsAbbr[m]);
        }
        return label;
    }

    function setOpenUpcoming(li, open, doScroll) {
        if (!li) return;
        var btn = li.querySelector(".k-row");
        var panel = li.querySelector(".k-panel");
        if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
        if (panel) {
            if (open) {
                panel.removeAttribute("inert");
                panel.setAttribute("aria-hidden", "false");
            } else {
                panel.setAttribute("inert", "");
                panel.setAttribute("aria-hidden", "true");
            }
        }
        var key = li.getAttribute("data-key");
        if (open) {
            cal.upOpen = key;
            if (key && String(key).length === 8) {
                setConcertParam(String(key).slice(0, 4) + "-" + String(key).slice(4, 6) + "-" + String(key).slice(6, 8));
            }
        } else {
            if (cal.upOpen === key) { cal.upOpen = null; setConcertParam(null); }
            else if (!cal.upOpen) setConcertParam(null);
        }
        if (!open) {
            li.classList.remove("is-open");
            var confDel = li.querySelector(".conc-del.is-confirm");
            if (confDel) setConcertDelState(confDel, false, calLang());
            return;
        }
        cal.pastAnchor = false;

        // Nyitáskor a kép betöltése (data-src → src), majd ha a kép kész,
        // a panel kinyílik — a kép a panelal együtt jelenik meg, nem úszik
        // be külön (max 400 ms várakozás, hogy lassú hálón se tűnjön
        // törötnek).
        li.classList.add("is-open");
        var img = panel ? panel.querySelector("img[data-src]") : null;
        var openPanel = function () {
            if (!li.classList.contains("is-open")) return;
            if (doScroll) scrollOpenedRowIntoPlace(li, panel);
        };
        if (!img) { openPanel(); return; }
        var srcset = img.getAttribute("data-srcset");
        if (srcset) { img.setAttribute("srcset", srcset); img.removeAttribute("data-srcset"); }
        img.src = img.getAttribute("data-src");
        img.removeAttribute("data-src");
        var wait = img.decode ? img.decode().catch(function () {}) : Promise.resolve();
        Promise.race([wait, new Promise(function (resolve) { setTimeout(resolve, 400); })]).then(openPanel);
    }

    // Mobil akkordion-panel kuka gombja (csak bejelentkezve): a panel tetején
    // jobbra, 36×36 tömör ink négyzet; ugyanaz a „?” → törlés viselkedés,
    // a kattintás nem nyitja/csukja az akkordiont (stopPropagation).
    function buildUpcomingDelBar(item) {
        var bar = document.createElement("div");
        bar.className = "k-del-bar";
        var btn = makeConcertDelButton("conc-del", "conc-del-icon", "conc-del-q");
        setConcertDelState(btn, false, calLang());
        btn.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            onUpcomingDelClick(btn, item);
        });
        bar.appendChild(btn);
        return bar;
    }

    function onUpcomingDelClick(btn, item) {
        var lang = calLang();
        if (!btn.classList.contains("is-confirm")) {
            setConcertDelState(btn, true, lang);
            return;
        }
        setConcertDelState(btn, false, lang);
        var li = btn.closest ? btn.closest(".k-item") : null;
        var key = li ? li.getAttribute("data-key") : null;
        // Az akkordion zárul (és a ?concert= is törlődik), majd a törlés a
        // modellből; a lista a modellel újraépül.
        if (li) setOpenUpcoming(li, false, false);
        deleteConcertViaHook(item, function (ok) {
            if (ok) { focusCalMain(); return; }
            if (key && cal.main && cal.main.isConnected) {
                cal.upOpen = key;
                rebuildCal();
            }
        });
    }

    function buildUpcomingList() {
        if (!cal.main || !cal.main.isConnected) return;
        var host = cal.main.querySelector(".k-up");
        if (!host) return;
        // Ha egy nyitó-görgetés épp fut (pl. deep link a betöltéskor, amit a
        // betűkészlet-érkezés utáni újraépítés félbeszakít), a nyitott sorhoz
        // az új listában is elindítjuk, különben a landolás elmaradna.
        var reopenScroll = !!rowScrollCancel;
        host.innerHTML = "";
        if (!cal.loaded) return;   // amíg a JSON töltődik, nem villantunk üres állapotot
        var lang = calLang();
        var t = I18N[lang];
        var today = calToday();
        var todayYear = today.getFullYear();
        var floorKey = dkey(pastListFloor());
        // A lista a mai naptól előre (közelgő) ÉS a desktop múlt-oldaláig
        // (shift -1, PAST_LIST_WEEKS hét) visszamenőleg (múlt) tartalmazza a
        // koncerteket. A múlt sorai a mai nap FÖLÖTT állnak: felfelé görgetve
        // jönnek elő, halkítva (k-item--past).
        var items = (cal.concerts || []).filter(function (rec) {
            return dkey(rec.date) >= floorKey;
        });
        var hasUpcoming = items.some(function (rec) { return isUpcomingDay(rec.date); });
        function buildUpcomingEmpty() {
            var empty = document.createElement("p");
            empty.className = "k-empty";
            empty.appendChild(document.createTextNode(t.upcomingEmpty + " "));
            var emptyLink = document.createElement("a");
            emptyLink.href = "/elerhetoseg/";
            emptyLink.textContent = t.contact;
            empty.appendChild(emptyLink);
            return empty;
        }

        if (!items.length) {
            host.appendChild(buildUpcomingEmpty());
            return;
        }

        // A dátum-oszlop a leghosszabb hónapnévhez (szept.) van
        // méretezve, hogy a címek minden sorban ugyanazon az x-en kezdődjenek.
        // A hónapnevek a keskeny nézetben mindig rövidítettek.
        var narrowMon = true;
        var probe = document.createElement("span");
        probe.style.position = "absolute";
        probe.style.visibility = "hidden";
        probe.style.whiteSpace = "nowrap";
        probe.style.pointerEvents = "none";
        probe.className = "k-mon";
        // A leghosszabb lehetséges felirat: ha vált az év, a második évvel jelölt
        // hónap ("2027. szept." / "Sept 2027") a legszélesebb.
        var nextYear = items.some(function (rec) { return rec.date.getFullYear() !== todayYear; }) ? todayYear + 1 : null;
        probe.textContent = lang === "en"
            ? t.monthsAbbr[8] + (nextYear ? " " + nextYear : "")
            : (nextYear ? nextYear + ". " : "") + t.monthsAbbr[8];
        host.appendChild(probe);
        var monW = probe.getBoundingClientRect().width;
        probe.className = "k-day";
        probe.textContent = "30";
        var dayW = probe.getBoundingClientRect().width;
        probe.remove();
        host.style.setProperty("--k-date-w", Math.ceil(dayW + 8 + monW) + "px");

        var ul = document.createElement("ul");
        ul.className = "k-list";
        var lastMonth = -1;

        items.forEach(function (rec, idx) {
            var d = rec.date;
            var item = rec.item || {};
            var monthKey = d.getFullYear() * 12 + d.getMonth();
            var showMon = monthKey !== lastMonth;
            lastMonth = monthKey;
            var wdIdx = (d.getDay() + 6) % 7;
            var title = locField(item, "title", lang);
            var cTime = item.time != null ? String(item.time).trim() : "";
            var dateLabel = lang === "en"
                ? t.wdLong[wdIdx] + ", " + d.getDate() + " " + t.months[d.getMonth()] + " " + d.getFullYear()
                : d.getFullYear() + ". " + t.months[d.getMonth()] + " " + d.getDate() + "., " + t.wdLong[wdIdx];

            var li = document.createElement("li");
            li.className = "k-item" + (isUpcomingDay(d) ? "" : " k-item--past");
            li.setAttribute("data-key", rec.key);

            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "k-row";
            btn.setAttribute("aria-expanded", "false");
            var panelId = "k-panel-" + idx;
            btn.setAttribute("aria-controls", panelId);
            btn.setAttribute("aria-label", dateLabel + (title ? " — " + title : ""));

            var dateSpan = document.createElement("span");
            dateSpan.className = "k-date";
            var dayEl = document.createElement("span");
            dayEl.className = "k-day";
            dayEl.textContent = String(d.getDate());
            dateSpan.appendChild(dayEl);
            if (showMon) {
                var monEl = document.createElement("span");
                monEl.className = "k-mon";
                monEl.textContent = upcomingMonthLabel(d, lang, narrowMon, todayYear);
                dateSpan.appendChild(monEl);
            }
            btn.appendChild(dateSpan);

            var titleEl = document.createElement("span");
            titleEl.className = "k-title";
            titleEl.textContent = title;
            btn.appendChild(titleEl);

            var wdEl = document.createElement("span");
            wdEl.className = "k-wd";
            wdEl.setAttribute("aria-hidden", "true");
            wdEl.textContent = t.wdShort[wdIdx];
            btn.appendChild(wdEl);
            li.appendChild(btn);

            var panel = document.createElement("div");
            panel.className = "k-panel";
            panel.id = panelId;
            panel.setAttribute("role", "region");
            panel.setAttribute("aria-label", title || dateLabel);
            panel.setAttribute("inert", "");
            panel.setAttribute("aria-hidden", "true");
            var inner = document.createElement("div");
            inner.className = "k-panel-in";
            if (isAdminLoggedIn()) inner.appendChild(buildUpcomingDelBar(rec.item || {}));

            if (item.photo) {
                var fig = document.createElement("figure");
                fig.className = "k-photo";
                var focus = item.photoFocus && String(item.photoFocus).trim();
                fig.style.setProperty("--k-focus", focus || "50% 20%");
                var img = document.createElement("img");
                // data-src: a képet nyitáskor töltjük be (nem a lista
                // betöltésekor), hogy nyitáskor azonnal ott legyen.
                img.setAttribute("data-src", String(item.photo));
                img.alt = "";
                img.loading = "lazy";
                img.decoding = "async";
                img.setAttribute("sizes", "(max-width: 960px) 100vw, 50vw");
                if (item.photoWidth) img.setAttribute("width", item.photoWidth);
                if (item.photoHeight) img.setAttribute("height", item.photoHeight);
                if (item.photoSrcset) img.setAttribute("data-srcset", item.photoSrcset);
                applyImageZoom(img, item.photoZoom, focus || "50% 20%");
                fig.appendChild(img);
                inner.appendChild(fig);
            }

            var body = document.createElement("div");
            body.className = "k-body";
            // A panel nem ismétli meg a koncert címét — az a sorban már ott
            // van (a kinyílt panel a sor ALATT folytatódik).
            var metaParts = [];
            if (cTime) metaParts.push(displayTime(cTime, lang));
            var placeText = [locField(item, "city", lang), locField(item, "place", lang)]
                .filter(function (x) { return x && x.trim(); }).join(", ");
            if (placeText) metaParts.push(placeText);
            if (metaParts.length) {
                var meta = document.createElement("div");
                meta.className = "k-meta";
                metaParts.forEach(function (txt) {
                    var s = document.createElement("span");
                    s.textContent = txt;
                    meta.appendChild(s);
                });
                body.appendChild(meta);
            }
            if (Array.isArray(item.programme) && item.programme.length) {
                var prog = document.createElement("ul");
                prog.className = "k-prog";
                item.programme.forEach(function (p) {
                    if (!p) return;
                    var liP = document.createElement("li");
                    if (typeof p === "string") liP.textContent = p;
                    else {
                        liP.textContent = [locField(p, "composer", lang), locField(p, "work", lang)]
                            .filter(function (x) { return x && x.trim(); }).join(" — ");
                    }
                    prog.appendChild(liP);
                });
                if (prog.children.length) body.appendChild(prog);
            }
            var collText = locField(item, "collaborators", lang);
            if (collText && collText.trim()) {
                var coll = document.createElement("p");
                coll.className = "k-text";
                coll.textContent = collText;
                body.appendChild(coll);
            }
            var bodyText = locField(item, "text", lang);
            if (bodyText && bodyText.trim()) {
                var txtEl = document.createElement("p");
                txtEl.className = "k-text";
                txtEl.textContent = bodyText;
                body.appendChild(txtEl);
            }
            var ticket = item.ticketUrl || item.url;
            if (ticket && String(ticket).trim()) {
                var link = document.createElement("a");
                link.className = "k-link";
                link.href = String(ticket).trim();
                link.target = "_blank";
                link.rel = "noopener";
                link.textContent = t.tickets;
                body.appendChild(link);
            }

            inner.appendChild(body);
            panel.appendChild(inner);
            li.appendChild(panel);
            ul.appendChild(li);
        });

        host.appendChild(ul);
        host.onclick = function (ev) {
            var btn = ev.target && ev.target.closest ? ev.target.closest(".k-row") : null;
            if (!btn || !host.contains(btn)) return;
            var li = btn.parentElement;
            var open = !li.classList.contains("is-open");
            if (open) {
                var cur = host.querySelector(".k-item.is-open");
                if (cur && cur !== li) setOpenUpcoming(cur, false, false);
            }
            setOpenUpcoming(li, open, true);
        };

        if (cal.upOpen) {
            var openLi = ul.querySelector('.k-item[data-key="' + cal.upOpen + '"]');
            if (openLi) setOpenUpcoming(openLi, true, reopenScroll);
            else cal.upOpen = null;
        }
        // Deep link mobilon: ?concert= → a megfelelő sor kinyílik.
        var dl = concertParamIso();
        if (dl) {
            var dld = parseISO(dl);
            var dlLi = dld ? ul.querySelector('.k-item[data-key="' + String(dkey(dld)) + '"]') : null;
            if (dlLi && !dlLi.classList.contains("is-open")) setOpenUpcoming(dlLi, true, true);
            revealPage();
        }
        if (!hasUpcoming) host.appendChild(buildUpcomingEmpty());
        // Belépéskor a lista a mai nappal kezdődjön: az első közelgő sor a
        // nézet tetejére kerül, a fölötte álló múlt-sorok felfelé görgetéssel
        // érhetők el. Csak közvetlen belépéskor (nincs nyitott sor / deep
        // link), hogy az átméretezés és a nyelvváltás ne húzza el a nézetet.
        if (cal.pastAnchor) {
            var pastLi = ul.querySelector(".k-item--past");
            var firstUpLi = ul.querySelector(".k-item:not(.k-item--past)");
            if (pastLi && firstUpLi && !cal.upOpen && !concertParamIso()) {
                var landOnUpcoming = function () {
                    if (firstUpLi.isConnected) {
                        window.scrollTo(0, firstUpLi.getBoundingClientRect().top + window.pageYOffset);
                    }
                };
                if (window.requestAnimationFrame) {
                    window.requestAnimationFrame(function () { window.requestAnimationFrame(landOnUpcoming); });
                } else {
                    landOnUpcoming();
                }
                // A betűkészlet-érkezés / betöltés utáni layout-változás
                // elmozdíthatja a nézetet (a fejléc- és sormagasságok
                // utólag állnak be): amíg a látogató nem nyúlt a laphoz,
                // még egyszer a mai sorra horgonyzunk.
                if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
                    document.fonts.ready.then(function () {
                        if (cal.pastAnchor) landOnUpcoming();
                    });
                }
                if (document.readyState !== "complete") {
                    window.addEventListener("load", function () {
                        if (cal.pastAnchor) landOnUpcoming();
                    }, { once: true });
                }
            }
        }
    }

    function rebuildCal() {
        if (!cal.main || !cal.main.isConnected) return;
        // Átméretezéskor az esetleg NYITOTT koncert-panel nem zárul be és nem
        // is nyílik újra animációval: a meglévő panel a rács új geometriájához
        // igazodik (áthelyezés + újrarenderelés, nyitva marad), a fókuszt és a
        // belső görgetést is megtartva. A destroyCalPanel a régi elemet szedi le.
        var keep = null;
        if (cal.panelOpen && cal.panelDate && cal.panelItem && cal.panelEl) {
            var keepScrollEl = cal.panelEl.querySelector(".cal-panel-scroll");
            keep = {
                date: cal.panelDate,
                item: cal.panelItem,
                button: cal.panelButton || null,
                scroll: keepScrollEl ? keepScrollEl.scrollTop : 0,
                focus: cal.panelEl.contains(document.activeElement)
            };
        }
        destroyCalPanel();
        var main = cal.main;
        if (isNarrow()) {
            // Keskeny nézet: a naptár nem épül, a közelgő-lista igen; a
            // görgetés természetes (nincs page-lock), a main magassága auto.
            main.style.height = "";
            main.style.removeProperty("--row-h");
            document.documentElement.classList.remove("page-lock");
            syncCalEmpty(main);
            buildUpcomingList();
            return;
        }
        // Szerkesztő nézetben (/koncertek/, html.is-editing) a naptár rejtve
        // van és a lap természetes görgetéssel él — ilyenkor nincs page-lock.
        if (!document.documentElement.classList.contains("is-editing")) {
            document.documentElement.classList.add("page-lock");
        }
        syncCalEmpty(main);
        var m = calMeasure(main);
        if (!m) return;
        cal.N = m.N;
        cal.rowH = m.rowH;

        main.style.setProperty("--row-h", m.rowH + "px");
        // a <main> a nézetablak maradékát tölti ki (a rács ennél rövidebb lehet:
        // a sorok a fejléc magasságáig érnek, alattuk a maradék sáv üres).
        main.style.height = m.avail + "px";
        cal.viewportEl.style.height = (m.N * m.rowH) + "px";

        // A halványuló függőleges vonalak rétege: az utolsó látható sor
        // tetejétől a <main> (a site) aljáig tart, 100% → 0% opacity.
        if (!cal.fadeEl) {
            var calRoot = main.querySelector(".cal");
            if (calRoot) {
                cal.fadeEl = document.createElement("div");
                cal.fadeEl.className = "cal-fade";
                cal.fadeEl.setAttribute("aria-hidden", "true");
                for (var fi = 0; fi < 7; fi++) cal.fadeEl.appendChild(document.createElement("span"));
                calRoot.appendChild(cal.fadeEl);
            }
        }
        if (cal.fadeEl) {
            var fadeTop = (m.N - 1) * m.rowH;
            cal.fadeEl.style.top = fadeTop + "px";
            cal.fadeEl.style.height = Math.max(1, m.gridAvail - fadeTop) + "px";
        }

        cal.rowsEl.style.gridTemplateColumns = "repeat(7, minmax(0, 1fr))";
        cal.rowsEl.style.gridTemplateRows = "repeat(" + (3 * m.N - 2) + ", " + m.rowH + "px)";

        cal.controlsEl.style.gridTemplateColumns = "repeat(7, minmax(0, 1fr))";
        cal.controlsEl.style.gridTemplateRows = "repeat(" + m.N + ", " + m.rowH + "px)";

        buildCalCells(m.N);
        // a rebuild nem animál: a várakozó lépés elavul, a transition leáll
        cal.shiftPending = 0;
        cal.shiftBusyUntil = 0;
        cal.shiftDir = 0;
        cal.shiftMs = shiftTransitionMs() || 420;
        if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
        applyShiftTransform(false);
        renderCalControls(false);

        // Deep link: ?concert=YYYY-MM-DD → a panel kinyílik (újratöltés,
        // megosztott link). Mobilon a lista-sor nyílik (buildUpcomingList).
        // Ha átméretezéskor már volt nyitott panel, azt állítjuk vissza
        // animáció nélkül (a deep-link útvonal nem nyit újra).
        var dl = concertParamIso();
        if (keep) {
            restoreCalPanel(keep);
        } else if (dl && cal.loaded && !cal.panelOpen) {
            var dd = parseISO(dl);
            if (dd && cal.concertKeys && hasConcert(cal.concertKeys, dd)) {
                openCalPanel(dd, cal.concertKeys[dkey(dd)], null);
            }
            revealPage();
        }
    }

    // ── Shift-lépés ütemező (nincs féltávon fordulás) ───────────────────
    // Amíg a sorok 420ms-es transform-transition-je fut, NEM írjuk át a
    // transformot (az a futó lépést fékezné és visszafordítaná). A beérkező
    // szándék (ellentétes vagy azonos irányú) legfeljebb EGY lépésként
    // várakozik, és a transition vége után normál animált lépésként indul a
    // nyugalmi állapotból — így lépésenként egyetlen tiszta, monoton görbe
    // lesz. Csökkentett mozgásnál nincs transition: azonnal lépünk, nincs sor.
    function shiftTransitionMs() {
        var rows = cal.rowsEl;
        if (!rows || prefersReducedMotion()) return 0;
        var raw = (getComputedStyle(rows).transitionDuration || "0s");
        var parts = raw.split(",");
        var ms = 0;
        for (var i = 0; i < parts.length; i++) {
            var s = parts[i].trim();
            var v = parseFloat(s);
            if (!isFinite(v)) continue;
            var val = /ms$/.test(s) ? v : v * 1000;
            if (val > ms) ms = val;
        }
        return ms;
    }

    // A 420ms-es sor-transition hossza + ráhagyás: a CSS-transition indulása
    // képkocka-késéssel járhat, ezért a busy-ablak ennyivel hosszabb (a
    // transitionend korábban is feloldja).
    var SHIFT_SLACK = 60;

    // Futo shift: időbélyeg (nincs getAnimations/getComputedStyle a kerék-
    // útban — az minden eseményre kényszerített stílusszámítás volt).
    function calShiftBusy() {
        if (prefersReducedMotion()) return false;
        return performance.now() < (cal.shiftBusyUntil || 0);
    }

    function applyShiftStep(dir) {
        if (!dir) return false;
        var next = cal.shift + dir;
        if (next < -1 || next > 1 || next === cal.shift) return false;
        cal.shift = next;
        cal.shiftDir = dir;
        // A busy-ablak a transition hossza + SHIFT_SLACK: a CSS-transition a
        // stílus-újraszámolás képkockájában indul (később, mint a mostani
        // performance.now()), így a puszta 420ms-nyi időből számolt ablak
        // néhány ms-mal korábban lejárna, mint a transitionend — és egy
        // akkor érkező lépés féltávon fordítaná a sorokat (applyWithReverse),
        // míg a fejléc-morph a saját 420ms-es ívén maradna. A ráhagyással a
        // lépés vagy a transitionend-ig vár (ami korábban is feloldhatja a
        // busy-t), vagy a pót-időzítőig.
        cal.shiftBusyUntil = performance.now() + (cal.shiftMs || 420) + SHIFT_SLACK;
        applyShiftTransform(true);
        renderCalControls();
        return true;
    }

    function flushShiftQueue() {
        if (!cal.shiftPending) return;
        if (!cal.main || !cal.main.isConnected) { cal.shiftPending = 0; return; }
        if (calShiftBusy()) { armShiftFlush(); return; }
        var dir = cal.shiftPending;
        cal.shiftPending = 0;
        applyShiftStep(dir);
    }

    function armShiftFlush() {
        if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
        if (!cal.shiftPending) return;
        var ms = cal.shiftMs || shiftTransitionMs();
        if (!ms) { flushShiftQueue(); return; }
        cal.shiftFlushTimer = window.setTimeout(function () {
            cal.shiftFlushTimer = 0;
            if (calShiftBusy()) { armShiftFlush(); return; }
            flushShiftQueue();
        }, ms + SHIFT_SLACK + 20);
    }

    // Egy lépés kérése (kerék, gomb, fejléc-nyíl). Ha épp transition fut,
    // a lépés várakozik (max. 1; a legfrissebb szándék számít), különben
    // azonnal, animálva lépünk.
    function requestShiftStep(dir) {
        if (!dir || !cal.main || !cal.main.isConnected) return false;
        if (calShiftBusy()) {
            // Azonos irányban a következő lépés AZONNAL indul: a CSS
            // transition a jelenlegi (félúton lévő) pozícióból retargetel,
            // így a mozgás nem áll meg és nem vár 420 ms-ot. Ellentétes
            // irányban a futó lépés befejeződik, és a másik után jön
            // (nincs féltávon fordulás).
            // ...de a középső (mai) oldalt nem lehet átlépni: ha a futó lépés
            // épp oda tart (cal.shift === 0), a további ugyanilyen irányú
            // szándék elvész — a középső oldalon meg kell állni, és új
            // görgetéssel lehet továbbmenni. Ilyenkor a korábban várakozó
            // (ellenkező irányú) lépés is elavul: a legfrissebb szándék az
            // azonos irányú, a középsőn maradás.
            if (cal.shiftDir === dir) {
                if (cal.shift === 0) {
                    if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
                    cal.shiftPending = 0;
                    return false;
                }
                var stepped = applyShiftStep(dir);
                if (!stepped) return false;   // pl. szélső oldal: a várakozó lépés marad
                if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
                cal.shiftPending = 0;
                return true;
            }
            var next = cal.shift + dir;
            if (next < -1 || next > 1 || next === cal.shift) return false;
            cal.shiftPending = dir;
            armShiftFlush();
            return false;
        }
        if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
        cal.shiftPending = 0;
        return applyShiftStep(dir);
    }

    function onCalRowsTransitionEnd(event) {
        if (event.target !== cal.rowsEl || event.propertyName !== "transform") return;
        cal.shiftBusyUntil = 0;
        if (cal.shiftPending) flushShiftQueue();
    }

    function onCalControlsClick(event) {
        var btn = event.target && event.target.closest ? event.target.closest(".cal-btn") : null;
        if (!btn || !cal.controlsEl.contains(btn)) return;
        // A split-fejlécben a Ház a látható krémsáv (a fekete mező fölött)
        // ül: az ottani kattintás a főoldalra visz, ahogy a Ház-gombnak
        // kell. A fekete mezőn a kattintás a Korábbi nézetet hozza.
        if (btn.classList.contains("cal-btn--head") && event.detail !== 0 && !wheelClicking) {
            var hr = btn.getBoundingClientRect();
            var inkTop = parseFloat(getComputedStyle(btn).getPropertyValue("--ink-top"));
            if (!isFinite(inkTop)) inkTop = hr.height * 2 / 3;
            if (event.clientY < hr.top + inkTop) {
                event.preventDefault();
                swapContent("/", true);
                return;
            }
        }
        var wasUp = btn.classList.contains("cal-btn--up");
        var wasDown = btn.classList.contains("cal-btn--down");
        if (wasDown) requestShiftStep(1);
        else if (wasUp) requestShiftStep(-1);

        // A kerék által szintetizált kattintás nem lopja el a fókuszt: a
        // görgetésnél a fókusz marad, ahol volt (csak valódi kattintás/
        // billentyű fókuszál a gombra).
        if (wheelClicking) return;

        // Fókusz: ha a megnyomott gomb még létezik, maradjon rajta; különben
        // az ellenkező gombra, végső esetben a <main>-ra kerül.
        var same = cal.controlsEl.querySelector((wasUp ? ".cal-btn--up" : ".cal-btn--down") + ":not(.cal-btn--ghost)");
        var other = cal.controlsEl.querySelector((wasUp ? ".cal-btn--down" : ".cal-btn--up") + ":not(.cal-btn--ghost)");
        var target = same || other || cal.main;
        try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }

    function onCalRowsClick(event) {
        var btn = event.target && event.target.closest ? event.target.closest(".cal-tulip-btn") : null;
        if (!btn || !cal.rowsEl || !cal.rowsEl.contains(btn)) return;
        var date = btn.getAttribute("data-concert-date");
        var parsed = parseISO(date);
        var item = parsed && cal.concertKeys ? cal.concertKeys[dkey(parsed)] : null;
        document.dispatchEvent(new CustomEvent("concert:open", {
            detail: { date: date, concert: item || null, button: btn }
        }));
    }

    // ── Koncert-nyitó panel (asztali): C–E oszlopok, a 2. sor tetejétől ───
    // A .cal-rows testvére a <main>-ben, abszolút pozícióval a mérhető
    // rács-geometriából (colW, rowH): bal = 2·colW, jobb = 5·colW (+1px,
    // hogy a jobb oldali 1px keret a C/E határ vonalára essen), felső =
    // 1·rowH (a 2. sor teteje a <main>-en belül), alsó maximum = 6·rowH
    // (a 6. sor alja). A magasság a tartalomhoz igazodik; a maximum felett
    // a .cal-panel-scroll belsőleg gördül, láthatatlan scrollbarral.
    // A nyitott koncert a címben: ?concert=YYYY-MM-DD — újratöltéskor,
    // megosztott linken (mobilon is) ugyanaz a koncert nyílik.
    function concertParamIso() {
        try {
            var q = new URLSearchParams(window.location.search).get("concert");
            if (!q) return null;
            var pd = parseISO(q);
            return pd ? isoDate(pd) : null;
        } catch (err) { return null; }
    }
    function setConcertParam(iso) {
        try {
            var u = new URL(window.location.href);
            if (iso) u.searchParams.set("concert", iso);
            else u.searchParams.delete("concert");
            window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
        } catch (err) { /* ignore */ }
    }
    // A betöltési belépő (html.is-loading) levétele: a fejléc lecsúszik, a
    // tartalom beúszik. ?concert= deep linknél csak a panel (vagy mobil sor)
    // megnyílása után indul, különben a lap félig kész állapotban villanna.
    var pageRevealed = false;
    function revealPage() {
        if (pageRevealed) return;
        pageRevealed = true;
        var de = document.documentElement;
        window.requestAnimationFrame(function () {
            window.requestAnimationFrame(function () {
                de.classList.remove("is-loading");
            });
        });
    }
    var CAL_PANEL_TITLE_ID = "cal-panel-title";
    var CAL_PANEL_MS = 520;

    function calPanelMetrics() {
        if (!cal.main || !cal.main.isConnected) return null;
        var m = calMeasure(cal.main);
        if (!m) return null;
        var colW = cal.main.clientWidth / 7;
        if (!(colW > 0)) return null;
        var maxH = Math.min(5 * m.rowH + 1, cal.main.clientHeight - m.rowH);
        if (!(maxH > 0)) maxH = 5 * m.rowH + 1;
        // A panel bal/jobb éle a C, illetve E oszlop vonalára ül; a naptár
        // vonalai a round(k·colW) egész CSS px-en állnak (a fejléc
        // border-left-jeivel együtt), ezért a panelt is ezekre az egész
        // px-ekre tesszük (a +1 px a jobb oldali 1px keret a vonal pixelére
        // esik). Tört left/width mellett a panel kerete félig átlátszó
        // (antialiasing) 1 px-es vonalat rajzolna a rács vonala mellé.
        var leftPx = Math.round(2 * colW);
        var rightPx = Math.round(5 * colW) + 1;
        return { left: leftPx, top: m.rowH, width: rightPx - leftPx, colW: colW, maxH: maxH };
    }

    function calPanelCloseIcon() {
        var svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", "cal-panel-close-icon");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        var p1 = document.createElementNS(SVG_NS, "path");
        p1.setAttribute("d", "M5.5 5.5 18.5 18.5");
        var p2 = document.createElementNS(SVG_NS, "path");
        p2.setAttribute("d", "M18.5 5.5 5.5 18.5");
        svg.appendChild(p1);
        svg.appendChild(p2);
        return svg;
    }

    // ── Admin kuka gomb a koncert-panelen (csak bejelentkezve) ───────────
    // Bejelentkezve (a „Szerkesztés” fab / admin-sáv megvan, html[data-admin])
    // a koncert-panelben egy kuka négyzet ül: asztali .cal-panel-del a ✕
    // mellé balra, mobil .conc-del a panel tetején jobbra. Első kattintásra
    // „?” megerősítés (is-confirm), másodikra törlés az inline-edit.js
    // hookján át (window.RebiAdminDeleteConcert — ott él a state.model).
    function isAdminLoggedIn() {
        return document.documentElement.getAttribute("data-admin") === "1";
    }

    function concertDelIcon(iconClass) {
        var svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", iconClass);
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        ["M4 6.5h16", "M9.5 6.5V4.2h5v2.3", "M6.5 6.5l1 13h9l1-13", "M10 10v5.5M14 10v5.5"]
            .forEach(function (d) {
                var p = document.createElementNS(SVG_NS, "path");
                p.setAttribute("d", d);
                svg.appendChild(p);
            });
        return svg;
    }

    // A kuka gomb felirata + „?” állapota (a látható ikon/szöveg CSS-sel vált).
    function setConcertDelState(btn, confirm, lang) {
        if (!btn) return;
        var t = I18N[lang] || I18N.hu;
        var label = confirm ? t.delConcertConfirm : t.delConcert;
        btn.classList.toggle("is-confirm", !!confirm);
        btn.setAttribute("aria-label", label);
        btn.setAttribute("title", label);
    }

    function makeConcertDelButton(btnClass, iconClass, qClass) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = btnClass;
        btn.appendChild(concertDelIcon(iconClass));
        var q = document.createElement("span");
        q.className = qClass;
        q.setAttribute("aria-hidden", "true");
        q.textContent = "?";
        btn.appendChild(q);
        return btn;
    }

    // Törlés az inline-edit.js state.model-jéből (hook): siker → true.
    function deleteConcertViaHook(item, done) {
        var hook = window.RebiAdminDeleteConcert;
        var result = false;
        if (typeof hook === "function" && item) {
            try { result = hook(item); } catch (err) { result = false; }
        }
        Promise.resolve(result).then(function (ok) {
            var v = ok === true;
            if (!v) closeConcertDelConfirms();
            if (typeof done === "function") done(v);
        }, function () {
            closeConcertDelConfirms();
            if (typeof done === "function") done(false);
        });
    }

    function closeConcertDelConfirms(except) {
        var btns = document.querySelectorAll(".cal-panel-del.is-confirm, .conc-del.is-confirm");
        var lang = calLang();
        for (var i = 0; i < btns.length; i++) {
            if (btns[i] !== except) setConcertDelState(btns[i], false, lang);
        }
    }

    function focusCalMain() {
        if (!cal.main || !cal.main.isConnected) return;
        try { cal.main.focus({ preventScroll: true }); } catch (err) {
            try { cal.main.focus(); } catch (e) { /* ignore */ }
        }
    }

    // Asztali panel kuka-kattintás: első → „?”, második → törlés + zárás.
    function onCalPanelDelClick(btn) {
        var lang = calLang();
        if (!btn.classList.contains("is-confirm")) {
            setConcertDelState(btn, true, lang);
            return;
        }
        var item = cal.panelItem;
        var date = cal.panelDate;
        var origin = cal.panelButton || null;
        setConcertDelState(btn, false, lang);
        if (!item || !date) return;
        // A panelt még a naptár-újrarender ELŐTT zárjuk, hogy a rebuildCal ne
        // restaurálja a törölt koncert paneljét (a keep csak nyitott panelre él).
        closeCalPanel(false);
        deleteConcertViaHook(item, function (ok) {
            if (ok) { focusCalMain(); return; }
            // Sikertelen törlés: a panel újra kinyílik, ne maradjon üres hely.
            if (cal.main && cal.main.isConnected && !cal.panelOpen) {
                openCalPanel(date, item, origin);
            }
        });
    }

    function buildCalPanelEl() {
        var panel = document.createElement("aside");
        panel.className = "cal-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-labelledby", CAL_PANEL_TITLE_ID);
        panel.setAttribute("tabindex", "-1");

        var scroll = document.createElement("div");
        scroll.className = "cal-panel-scroll";
        var inner = document.createElement("div");
        inner.className = "cal-panel-in";
        scroll.appendChild(inner);

        var closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "cal-panel-close";
        closeBtn.appendChild(calPanelCloseIcon());
        closeBtn.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            closeCalPanel(true);
        });

        var delBtn = null;
        if (isAdminLoggedIn()) {
            delBtn = makeConcertDelButton("cal-panel-del", "cal-panel-del-icon", "cal-panel-del-q");
            delBtn.addEventListener("click", function (event) {
                event.preventDefault();
                event.stopPropagation();
                onCalPanelDelClick(delBtn);
            });
            setConcertDelState(delBtn, false, calLang());
        }

        panel.appendChild(scroll);
        if (delBtn) panel.appendChild(delBtn);
        panel.appendChild(closeBtn);
        return panel;
    }

    function placeCalPanel(panel) {
        var m = calPanelMetrics();
        if (!m) return false;
        panel.style.left = m.left + "px";
        panel.style.top = m.top + "px";
        panel.style.width = m.width + "px";
        panel.style.setProperty("--cp-colw", m.colW + "px");
        panel._maxH = m.maxH;
        return true;
    }

    function layoutCalPanel(panel) {
        if (!panel) return;
        if (!panel._maxH) {
            var m = calPanelMetrics();
            panel._maxH = m ? m.maxH : Infinity;
        }
        panel.classList.remove("is-scroll");
        panel.style.height = "";
        var h = panel.getBoundingClientRect().height;
        // A magasság mindig EGÉSZ cellára ugrik (a rács vízszintes vonalára
        // ül az alsó keret; 1..5 sor, a 2. sor tetejétől a 6. sor aljáig).
        var rowH = cal.rowH || 0;
        if (rowH > 0) {
            var rows = Math.max(1, Math.ceil((h - 1) / rowH - 0.001));
            var snapped = rows * rowH + 1;
            if (h > panel._maxH + 0.5) {
                panel.classList.add("is-scroll");
                panel.style.height = panel._maxH + "px";
            } else {
                panel.style.height = Math.min(snapped, panel._maxH) + "px";
            }
        } else if (h > panel._maxH + 0.5) {
            panel.classList.add("is-scroll");
            panel.style.height = panel._maxH + "px";
        }
    }

    function renderCalPanel(panel, date, item, lang) {
        var t = I18N[lang];
        var inner = panel.querySelector(".cal-panel-in");
        if (!inner) return;
        var closeBtn = panel.querySelector(".cal-panel-close");
        if (closeBtn) closeBtn.setAttribute("aria-label", t.close);
        // A kuka gomb friss állapotban (kuka ikon, nem „?”) és a nyelv
        // szerinti felirattal — tartalomcsere / nyelvváltás után is.
        var delBtn = panel.querySelector(".cal-panel-del");
        if (delBtn) setConcertDelState(delBtn, false, lang);

        inner.replaceChildren();
        // A panel két hasábra bomlik: balra a szöveg, jobbra a (kivágott) kép.
        var mainCol = document.createElement("div");
        mainCol.className = "cal-panel-main";
        inner.appendChild(mainCol);

        var wdIdx = (date.getDay() + 6) % 7;
        var dateLabel = calDateLabel(date, wdIdx, lang);
        var titleText = locField(item, "title", lang).trim() || dateLabel;

        var h2 = document.createElement("h2");
        h2.className = "cal-panel-title";
        h2.id = CAL_PANEL_TITLE_ID;
        h2.textContent = titleText;
        mainCol.appendChild(h2);

        var cTime = item.time != null ? String(item.time).trim() : "";
        var whenText = dateLabel + (cTime ? " · " + displayTime(cTime, lang) : "");
        var placeText = [locField(item, "city", lang), locField(item, "place", lang)]
            .map(function (s) { return s.trim(); })
            .filter(function (s) { return s; })
            .join(", ");

        if (whenText || placeText) {
            var info = document.createElement("div");
            info.className = "cal-panel-info";
            var when = document.createElement("div");
            when.className = "cal-panel-when";
            when.textContent = whenText;
            info.appendChild(when);
            if (placeText) {
                var where = document.createElement("div");
                where.className = "cal-panel-where";
                where.textContent = placeText;
                info.appendChild(where);
            }
            mainCol.appendChild(info);
        }

        var progItems = [];
        if (Array.isArray(item.programme)) {
            item.programme.forEach(function (p) {
                if (!p) return;
                if (typeof p === "string") {
                    if (p.trim()) progItems.push({ composer: "", work: p.trim() });
                } else {
                    var comp = locField(p, "composer", lang).trim();
                    var work = locField(p, "work", lang).trim();
                    if (comp || work) progItems.push({ composer: comp, work: work });
                }
            });
        }
        if (progItems.length) {
            var sec = document.createElement("section");
            sec.className = "cal-panel-sec";
            var ul = document.createElement("ul");
            ul.className = "cal-panel-prog";
            progItems.forEach(function (p) {
                var li = document.createElement("li");
                if (p.composer) {
                    var cs = document.createElement("span");
                    cs.className = "cal-panel-composer";
                    cs.textContent = p.composer;
                    li.appendChild(cs);
                }
                if (p.composer && p.work) li.appendChild(document.createTextNode(" — "));
                if (p.work) {
                    var ws = document.createElement("span");
                    ws.className = "cal-panel-work";
                    ws.textContent = p.work;
                    li.appendChild(ws);
                }
                ul.appendChild(li);
            });
            sec.appendChild(ul);
            mainCol.appendChild(sec);
        }

        var collText = locField(item, "collaborators", lang).trim();
        var bodyText = locField(item, "text", lang).trim();
        if (collText || bodyText) {
            var sec2 = document.createElement("section");
            sec2.className = "cal-panel-sec";
            if (collText) {
                var cp = document.createElement("p");
                cp.className = "cal-panel-coll";
                var cpl = document.createElement("span");
                cpl.className = "cal-panel-coll-label";
                cpl.textContent = lang === "en" ? "With: " : "Közreműködik: ";
                cp.appendChild(cpl);
                cp.appendChild(document.createTextNode(collText));
                sec2.appendChild(cp);
            }
            if (bodyText) {
                bodyText.split(/\n\s*\n/).forEach(function (para) {
                    var trimmed = para.trim();
                    if (!trimmed) return;
                    var tp = document.createElement("p");
                    tp.className = "cal-panel-text";
                    tp.textContent = trimmed;
                    sec2.appendChild(tp);
                });
            }
            mainCol.appendChild(sec2);
        }

        var ticket = item.ticketUrl || item.url;
        if (ticket && String(ticket).trim()) {
            var sec3 = document.createElement("section");
            sec3.className = "cal-panel-sec";
            var link = document.createElement("a");
            link.className = "cal-panel-link";
            link.href = String(ticket).trim();
            link.target = "_blank";
            link.rel = "noopener";
            link.textContent = locField(item, "linkText", lang).trim() || t.tickets;
            sec3.appendChild(link);
            mainCol.appendChild(sec3);
        }
        // Kép jobbra: a magassága a bal hasáb magasságához igazodik (a
        // layoutCalPanel állítja a --cp-photo-h változót), a kép object-fit:
        // cover-rel van kivágva. Ha nincs fotó, a tulipános kép-hely marad.
        var fig = document.createElement("figure");
        fig.className = "cal-panel-photo";
        if (item.photo && String(item.photo).trim()) {
            var focus = item.photoFocus && String(item.photoFocus).trim();
            fig.style.setProperty("--focus", focus || "50% 20%");
            var img = document.createElement("img");
            img.src = String(item.photo).trim();
            img.alt = "";
            img.loading = "lazy";
            img.decoding = "async";
            // Az arány a kép tájolásából: álló kép 3:4, fekvő 4:3; amíg nem
            // töltődött be (vagy nincs kép), a széles a default.
            fig.setAttribute("data-ratio", "wide");
            img.addEventListener("load", function () {
                if (img.naturalWidth && img.naturalHeight) {
                    fig.setAttribute("data-ratio", img.naturalWidth > img.naturalHeight ? "wide" : "tall");
                    if (panel && panel.isConnected) layoutCalPanel(panel);
                }
            });
            applyImageZoom(img, item.photoZoom, focus || "50% 20%");
            fig.appendChild(img);
        } else {
            fig.setAttribute("data-ratio", "wide");
            fig.classList.add("cal-panel-photo--empty");
            fig.setAttribute("aria-hidden", "true");
            var phSvg = document.createElementNS(SVG_NS, "svg");
            phSvg.setAttribute("viewBox", "0 0 100 100");
            phSvg.setAttribute("aria-hidden", "true");
            phSvg.setAttribute("focusable", "false");
            var phUse = document.createElementNS(SVG_NS, "use");
            phUse.setAttribute("href", "#m-tulip");
            phSvg.appendChild(phUse);
            fig.appendChild(phSvg);
        }
        inner.appendChild(fig);
    }


    function openCalPanel(date, item, button) {
        if (!cal.main || !cal.main.isConnected || isNarrow() || !date || !item) return;
        var panel = cal.panelEl && cal.panelEl.isConnected ? cal.panelEl : null;
        var fresh = false;
        if (!panel) {
            panel = buildCalPanelEl();
            cal.panelEl = panel;
            fresh = true;
        }
        if (cal.panelRemoveTimer) {
            window.clearTimeout(cal.panelRemoveTimer);
            cal.panelRemoveTimer = 0;
        }
        if (panel._onEnd) {
            panel.removeEventListener("transitionend", panel._onEnd);
            panel._onEnd = null;
        }
        cal.panelItem = item;
        cal.panelDate = date;
        if (button) cal.panelButton = button;
        cal.panelOpen = true;
        cal.panelPendingOpen = null;

        if (!placeCalPanel(panel)) { destroyCalPanel(); return; }
        setConcertParam(isoDate(date));
        if (fresh) cal.main.appendChild(panel);
        renderCalPanel(panel, date, item, calLang());
        layoutCalPanel(panel);
        var scrollEl = panel.querySelector(".cal-panel-scroll");
        if (fresh) {
            panel.classList.remove("is-open");
            void panel.offsetWidth;
            panel.classList.add("is-open");
        } else {
            panel.classList.add("is-open");
        }
        if (scrollEl) scrollEl.scrollTop = 0;
        try { panel.focus({ preventScroll: true }); } catch (err) { panel.focus(); }
    }

    // Átméretezés utáni panel-visszaállítás (rebuildCal → keep): ugyanaz a
    // koncert az új geometrián, NYITVA, az is-open osztály a beszúrás előtt
    // kerül fel — így az elem első festett állapota máris nyitott, a
    // clip-path reveal animáció nem indul el újra (nem „nyílik újra").
    function restoreCalPanel(keep) {
        if (!cal.main || !cal.main.isConnected || isNarrow() || !keep || !keep.date || !keep.item) return;
        var panel = buildCalPanelEl();
        cal.panelEl = panel;
        cal.panelItem = keep.item;
        cal.panelDate = keep.date;
        cal.panelButton = keep.button || null;
        cal.panelOpen = true;
        cal.panelPendingOpen = null;
        if (!placeCalPanel(panel)) { destroyCalPanel(); return; }
        setConcertParam(isoDate(keep.date));
        panel.classList.add("is-open");
        cal.main.appendChild(panel);
        renderCalPanel(panel, keep.date, keep.item, calLang());
        layoutCalPanel(panel);
        var scEl = panel.querySelector(".cal-panel-scroll");
        if (scEl && keep.scroll) scEl.scrollTop = keep.scroll;
        if (keep.focus) {
            try { panel.focus({ preventScroll: true }); } catch (err) { panel.focus(); }
        }
    }

    // A nyitott panel tartalmának nyelvváltása ugyanazzal a morph-hullámmal:
    // a bal hasáb elemei kimennek (a kifelé tartó irányba), a szövegcsere a
    // láthatatlan ablakban történik (renderCalPanel), majd az új elemek a
    // befelé tartó oldalról ülepednek be. A panel maga (és a scroll) marad.
    function morphCalPanelContent(panel, lang) {
        if (prefersReducedMotion() || document.hidden) return false;
        var main = panel.querySelector(".cal-panel-main");
        if (!main) return false;
        var oldKids = Array.prototype.slice.call(main.children);
        if (!oldKids.length) return false;
        var dy = morphDirY(lang);
        var outDur = Math.round(MORPH_DUR * MORPH_HOLD_START);
        var inDur = Math.round(MORPH_DUR * (1 - MORPH_HOLD_END));
        oldKids.forEach(function (el, i) {
            var d = Math.min(i, MORPH_MAX_DELAY) * MORPH_STAGGER;
            el.style.willChange = "transform, opacity";
            // fill:both marad a csere pillanatáig (a rebuild eltávolítja a
            // csomópontot) — ha itt cancel-ölnénk, a régi szöveg újra
            // kipattanna a csere előtt.
            el.animate([
                { opacity: 1, transform: "translateY(0)", offset: 0, easing: MORPH_EASE_OUT },
                { opacity: 0, transform: "translateY(" + dy.out + "em)", offset: 1 }
            ], { duration: outDur, delay: d, fill: "both" });
        });
        var oldFig = panel.querySelector(".cal-panel-photo");
        if (oldFig) oldFig.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "both" });
        var swapAt = Math.min(oldKids.length - 1, MORPH_MAX_DELAY) * MORPH_STAGGER + outDur - 20;
        window.setTimeout(function () {
            if (!panel.isConnected || !cal.panelDate || !cal.panelItem) return;
            var scrollEl = panel.querySelector(".cal-panel-scroll");
            var st = scrollEl ? scrollEl.scrollTop : 0;
            renderCalPanel(panel, cal.panelDate, cal.panelItem, lang);
            layoutCalPanel(panel);
            if (scrollEl) scrollEl.scrollTop = st;
            var newMain = panel.querySelector(".cal-panel-main");
            if (newMain) {
                Array.prototype.forEach.call(newMain.children, function (el, i) {
                    var d = Math.min(i, MORPH_MAX_DELAY) * MORPH_STAGGER;
                    el.style.willChange = "transform, opacity";
                    var a = el.animate([
                        { opacity: 0, transform: "translateY(" + dy.into + "em)", offset: 0, easing: MORPH_EASE_IN },
                        { opacity: 1, transform: "translateY(0)", offset: 1 }
                    ], { duration: inDur, delay: d, fill: "both" });
                    a.onfinish = function () {
                        try { a.cancel(); } catch (err) { /* ignore */ }
                        el.style.willChange = "";
                    };
                });
            }
            var nf = panel.querySelector(".cal-panel-photo");
            if (nf) {
                var fb = nf.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 80, fill: "both" });
                fb.onfinish = function () { try { fb.cancel(); } catch (err) { /* ignore */ } };
            }
        }, Math.max(60, swapAt));
        return true;
    }

    function closeCalPanel(returnFocus) {
        var panel = cal.panelEl;
        if (!panel) { cal.panelOpen = false; return; }
        var wasOpen = cal.panelOpen;
        cal.panelOpen = false;
        cal.panelItem = null;
        cal.panelDate = null;
        if (!wasOpen) return;
        panel.classList.remove("is-open");
        var btn = cal.panelButton;
        if (cal.panelRemoveTimer) {
            window.clearTimeout(cal.panelRemoveTimer);
            cal.panelRemoveTimer = 0;
        }
        if (panel._onEnd) {
            panel.removeEventListener("transitionend", panel._onEnd);
            panel._onEnd = null;
        }
        var finish = function () {
            if (cal.panelRemoveTimer) {
                window.clearTimeout(cal.panelRemoveTimer);
                cal.panelRemoveTimer = 0;
            }
            if (panel._onEnd) {
                panel.removeEventListener("transitionend", panel._onEnd);
                panel._onEnd = null;
            }
            if (cal.panelEl === panel) cal.panelEl = null;
            if (panel.parentNode) panel.parentNode.removeChild(panel);
            var pend = cal.panelPendingOpen;
            cal.panelPendingOpen = null;
            if (pend && cal.main && cal.main.isConnected) {
                openCalPanel(pend.date, pend.item, pend.button);
            }
        };
        if (prefersReducedMotion()) {
            finish();
        } else {
            panel._onEnd = function (event) {
                if (event.target !== panel || event.propertyName !== "clip-path") return;
                finish();
            };
            panel.addEventListener("transitionend", panel._onEnd);
            cal.panelRemoveTimer = window.setTimeout(finish, CAL_PANEL_MS + 120);
        }
        if (!cal.panelPendingOpen) setConcertParam(null);
        if (returnFocus !== false) {
            var fb = btn && btn.isConnected && btn.offsetParent !== null ? btn : null;
            if (fb) {
                try { fb.focus({ preventScroll: true }); } catch (err) { fb.focus(); }
            }
        }
        document.dispatchEvent(new CustomEvent("concert:close", { detail: { button: btn } }));
    }

    function destroyCalPanel() {
        if (cal.panelRemoveTimer) {
            window.clearTimeout(cal.panelRemoveTimer);
            cal.panelRemoveTimer = 0;
        }
        var panel = cal.panelEl;
        if (panel) {
            if (panel._onEnd) {
                panel.removeEventListener("transitionend", panel._onEnd);
                panel._onEnd = null;
            }
            if (panel.parentNode) panel.parentNode.removeChild(panel);
        }
        cal.panelEl = null;
        cal.panelOpen = false;
        cal.panelItem = null;
        cal.panelDate = null;
        cal.panelButton = null;
    }

    function onConcertOpen(event) {
        var d = (event && event.detail) || {};
        if (!cal.main || !cal.main.isConnected || isNarrow()) return;
        var date = parseISO(d.date);
        if (!date || !d.concert) return;
        // Ha már nyitva van egy másik koncert: előbb az záródik (a saját
        // felfelé húzódó animációjával), és csak utána nyílik az új.
        if (cal.panelOpen && cal.panelEl && cal.panelDate &&
            (dkey(cal.panelDate) !== dkey(date) || cal.panelItem !== d.concert)) {
            cal.panelPendingOpen = { date: date, item: d.concert, button: d.button || null };
            closeCalPanel(false);
            return;
        }
        openCalPanel(date, d.concert, d.button || null);
    }
    document.addEventListener("concert:open", onConcertOpen);

    // Kattintás a panelen kívül: zár. Másik tulipánra kattintva nem itt zárunk
    // (a concert:open esemény cseréli a tartalmat), és a panelen belüli
    // kattintás sem zár (a Bezárás gomb saját kezelője).
    document.addEventListener("click", function (event) {
        if (!cal.panelOpen || !cal.panelEl) return;
        var target = event.target;
        if (target && target.closest && (target.closest(".cal-panel") || target.closest(".cal-tulip-btn") || target.closest(".site-header"))) return;
        closeCalPanel(true);
    }, true);

    // Bármi más kattintás (nem a „?” gombra): a megerősítő állapot megszűnik
    // — a következő szándék újra kuka ikonról indul.
    document.addEventListener("click", function (event) {
        var target = event.target;
        var keep = target && target.closest
            ? target.closest(".cal-panel-del.is-confirm, .conc-del.is-confirm")
            : null;
        closeConcertDelConfirms(keep);
    }, true);

    document.addEventListener("keydown", function (event) {
        if (!cal.panelOpen || !cal.panelEl) return;
        if (event.key === "Escape" || event.key === "Esc") {
            event.preventDefault();
            event.stopPropagation();
            closeCalPanel(true);
        }
    });

    // Görgetés asztali gépen: a keréknek NINCS saját lépés- vagy sor-logikája
    // — ha a döntés "lépés", a megfelelő gombot kattintja meg (.cal-btn--down
    // vagy .cal-btn--up, a .cal-btn--ghost kizárva), így pontosan ugyanaz az út
    // fut, mint a gombra kattintáskor: onCalControlsClick → requestShiftStep.
    // A döntés csak a deltaY nagyságán/irányán és az időzítésen múlik:
    //   - deltaMode normalizálás: 1 (sor) → ×16, 2 (oldal) → ×innerHeight;
    //   - egyetlen kattanás (>= WHEEL_STOP normalizált px) azonnal lép;
    //   - a küszöb alatti (trackpad) delták egy gesztuson belül összegyűlnek,
    //     és WHEEL_ACCUM összegnél lépnek;
    //   - egy gesztus = egy lépés; a lépés utáni lendület-farok nem lép;
    //   - ha két esemény között >= WHEEL_NEW_GAP ms telt el, ÚJ gesztus indul:
    //     a valódi egér-görgető ismételt notchai (80–140 ms) így mind külön
    //     lépést kapnak, míg a sűrű (16–40 ms), csökkenő trackpad-folyam egy
    //     gesztus marad.
    var WHEEL_NEW_GAP = 70;      // ms: ennyi szünet után új gesztus (egér-notch)
    var WHEEL_GAP = 160;         // ms csend után a gesztus lezárul (rövid)
    var WHEEL_GAP_DECAY = 280;   // ms csend a csökkenő (trackpad) farok után
    var WHEEL_STOP = 24;         // normalizált px: ekkora delta azonnal lép
    var WHEEL_ACCUM = 60;        // normalizált px: a küszöb alatti delták összege ennyinél lép
    var WHEEL_TAIL_MIN = 60;     // lendület-farok: lépés után ez alatt (vagy nem növekvő) nem lép
    var calWheelTimer = 0;
    var wheelLastT = 0;
    var wheelPrevAbs = 0;
    var wheelDecay = 0;
    var wheelDir = 0;
    var wheelAccum = 0;
    var wheelConsumed = false;
    var wheelClicking = false;   // épp a kerék szintetizál egy gomb-kattintást
    function resetWheelGesture() {
        cal.wheelGesture = false;
        wheelDir = 0;
        wheelAccum = 0;
        wheelPrevAbs = 0;
        wheelDecay = 0;
        wheelConsumed = false;
        wheelLastT = 0;
    }
    // deltaMode: 1 = sorok (egér egyes böngészőkben), 2 = oldalak.
    function wheelPx(event) {
        var d = event.deltaY;
        if (event.deltaMode === 1) d *= 16;
        else if (event.deltaMode === 2) d *= (window.innerHeight || 900);
        return d;
    }
    // A gomb aktiválása: valódi kattintásnál a natív click; a keréknél
    // szintetizált click (detail === 0, tehát a fejléc-gomb Ház-átvétele
    // kimarad) a wheelClicking jelzővel, hogy a fókusz ne ugorjon.
    function activateCalButton(btn, fromWheel) {
        if (!btn) return false;
        if (fromWheel) {
            wheelClicking = true;
            try { btn.click(); } finally { wheelClicking = false; }
        } else {
            btn.click();
        }
        return true;
    }
    function wheelActivateStep(dir) {
        if (!cal.controlsEl) return false;
        var sel = (dir > 0 ? ".cal-btn--down" : ".cal-btn--up") + ":not(.cal-btn--ghost)";
        return activateCalButton(cal.controlsEl.querySelector(sel), true);
    }
    function onCalWheel(event) {
        if (!cal.main || !cal.main.isConnected) return;
        // A /koncertek/ szerkesztő nézetében (a naptár rejtve) a kerék a
        // szerkesztőt görgeti, nem a naptárt lépteti.
        if (document.documentElement.classList.contains("is-editing")) return;
        if (isNarrow()) return;
        // Nyitott koncert-panel: a panel fölötti görgetés a panel (belső)
        // görgetése marad, a kívülről érkező görgetést elnyeljük — a naptár
        // nem lép. A panel bezárása után a kerék újra a naptárt mozgatja.
        if (cal.panelEl && event.target && event.target.closest && event.target.closest(".cal-panel")) return;
        if (cal.panelOpen) {
            event.preventDefault();
            return;
        }
        if (event.ctrlKey) return;
        var dy = wheelPx(event);
        if (!dy) return;
        var abs = Math.abs(dy);
        var dir = dy > 0 ? 1 : -1;
        var now = performance.now();
        if (cal.wheelGesture && (now - wheelLastT) >= WHEEL_NEW_GAP) resetWheelGesture();
        wheelLastT = now;
        var sameGes = cal.wheelGesture && dir === wheelDir;
        if (!cal.wheelGesture) {
            cal.wheelGesture = true;
            wheelDir = dir;
            wheelAccum = 0;
            wheelPrevAbs = 0;
            wheelDecay = 0;
            wheelConsumed = false;
        } else if (dir !== wheelDir) {
            // Irányváltás: új akkumuláció indul az új irányba.
            wheelDir = dir;
            wheelAccum = 0;
            wheelPrevAbs = 0;
            wheelDecay = 0;
            wheelConsumed = false;
        }
        // Lendület-farok a lépés után: csak csend (új gesztus) vagy egy
        // világosan új lökés (nagyobb delta) léphet újra.
        if (wheelConsumed) {
            if (abs < WHEEL_TAIL_MIN || abs <= wheelPrevAbs * 1.05) {
                wheelPrevAbs = abs;
                armWheelReset();
                return;
            }
            wheelAccum = 0;
            wheelConsumed = false;
        }
        wheelAccum += abs;
        // Lépés: egyetlen kattanás (>= WHEEL_STOP) vagy összegyűlt apró
        // delták (>= WHEEL_ACCUM). Csak ekkor nyomjuk el a görgetést.
        if (abs >= WHEEL_STOP || wheelAccum >= WHEEL_ACCUM) {
            wheelAccum = 0;
            wheelConsumed = true;
            event.preventDefault();
            wheelActivateStep(dir);
        }
        var decaying = sameGes && wheelPrevAbs > 0 && abs <= wheelPrevAbs * 0.98;
        wheelDecay = decaying ? wheelDecay + 1 : 0;
        wheelPrevAbs = abs;
        armWheelReset();
    }
    function armWheelReset() {
        if (calWheelTimer) window.clearTimeout(calWheelTimer);
        calWheelTimer = window.setTimeout(function () {
            calWheelTimer = 0;
            resetWheelGesture();
        }, wheelDecay >= 2 ? WHEEL_GAP_DECAY : WHEEL_GAP);
    }
    window.addEventListener("wheel", onCalWheel, { passive: false });

    function attachCal(main) {
        destroyCalPanel();
        cal.main = main;
        cal.pastAnchor = true;
        cal.shift = 0;
        cal.head = false;
        cal.splitP = 0;
        cal.splitV = 0;
        stopSplitAnim();
        stopArrowAnim();
        cal.rowsEl = main.querySelector(".cal-rows");
        cal.viewportEl = main.querySelector(".cal-viewport");
        cal.controlsEl = main.querySelector(".cal-controls");
        if (!cal.rowsEl || !cal.viewportEl || !cal.controlsEl) return;

        cal.controlsEl.addEventListener("click", onCalControlsClick);
        cal.rowsEl.addEventListener("click", onCalRowsClick);
        cal.rowsEl.addEventListener("transitionend", onCalRowsTransitionEnd);
        // a page-lock-ot a rebuildCal adja fel (desktop naptár); keskeny
        // nézetben a lista görgetése természetes marad.

        cal.shiftPending = 0;
        if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
        if (cal.concertKeys === null) cal.concertKeys = {};
        rebuildCal();
        loadConcerts();
    }

    function calDetach() {
        destroyCalPanel();
        cal.main = null;
        cal.rowsEl = null;
        cal.viewportEl = null;
        cal.controlsEl = null;
        cal.fadeEl = null;
        cal.wheelBusy = false;
        if (calWheelTimer) { window.clearTimeout(calWheelTimer); calWheelTimer = 0; }
        resetWheelGesture();
        cal.upOpen = null;
        cal.shift = 0;
        cal.shiftPending = 0;
        if (cal.shiftFlushTimer) { window.clearTimeout(cal.shiftFlushTimer); cal.shiftFlushTimer = 0; }
        document.documentElement.classList.remove("page-lock");
        stopSplitAnim();
        stopArrowAnim();
        cal.head = false;
        cal.splitP = 0;
        cal.splitV = 0;
        var headBtn = document.querySelector(".site-header .home-btn");
        if (headBtn) {
            headBtn.classList.remove("is-split");
            clearSplitVars(cal.controlsEl ? cal.controlsEl.querySelector(".cal-btn--up") : null, headBtn);
        }
    }

    function calOnResize() {
        if (cal.main && cal.main.isConnected) rebuildCal();
    }

    // Nyelvváltáskor a naptár ne épüljön újra (a vezérlők, a hónapnevek, a
    // napok és az idők animálnak) — csak az idők és a hónapnevek morpholnak.
    // A cellák stabilak (311 nap egyszer épül), a [data-en] + data-hu
    // párokat a morphSwap cseréli, a hónapnevek a data-full/abbr-t váltják,
    // az időket a displayTime() adja (a cellákban a .cal-time data-hu/ data-en).
    function calOnLanguage() {
        if (!cal.main || !cal.main.isConnected) return;
        if (isNarrow()) {
            destroyCalPanel();
            buildUpcomingList();
            return;
        }
        // Nyitott panel: a tartalmat az új nyelven morpholjuk (ugyanaz a
        // hullám és irány, mint a többi szövegé), közben a panel nyitva
        // marad; csökkentett mozgásnál / ha nincs mit animálni, azonnal
        // újraépítjük. A záródó panelt azonnal eltávolítjuk.
        if (cal.panelEl && cal.panelOpen && cal.panelDate && cal.panelItem) {
            var panel = cal.panelEl;
            if (!morphCalPanelContent(panel, calLang())) {
                var scrollEl = panel.querySelector(".cal-panel-scroll");
                var st = scrollEl ? scrollEl.scrollTop : 0;
                placeCalPanel(panel);
                renderCalPanel(panel, cal.panelDate, cal.panelItem, calLang());
                layoutCalPanel(panel);
                if (scrollEl) scrollEl.scrollTop = st;
            }
        } else if (cal.panelEl) {
            destroyCalPanel();
        }
        updateCalendarLanguage();
    }

    // A naptár szövegei nyelvváltáskor a helyükön morpholnak: az idő (a cella
    // .cal-time-ja), a hónapnév (a .cal-mon-ja), a naprövidítés (.cal-wd) és a
    // gomb felirata (.cal-btn-text) — ugyanaz a görbe/lépés, mint a többi
    // szövegé. A cellák NEM épülnek újra, így a shift, a kijelölt nap és a
    // scroll helyben marad. A párokat a cellaépítés adja (data-hu/data-en).
    // A morphSwap a [data-en] elemeket (.cal-rows, .cal-controls) kihagyja,
    // mert ezeket ez a függvény animálja.
    function updateCalendarLanguage() {
        if (!cal.rowsEl) return;
        var lang = calLang();
        var t = I18N[lang];
        var en = lang === "en";
        var events = cal.rowsEl.querySelectorAll(".cal-cell.is-concert");
        var ariaAttr = en ? "data-en-aria-label" : "data-hu-aria-label";
        for (var i = 0; i < events.length; i++) {
            var c = events[i];
            var timeEl = c.querySelector(".cal-time");
            if (timeEl) morphText(timeEl, timeEl.getAttribute(en ? "data-en" : "data-hu"), i);
            var tb = c.querySelector(".cal-tulip-btn");
            if (tb) tb.setAttribute("aria-label", tb.getAttribute(ariaAttr) || "");
            c.setAttribute("aria-label", c.getAttribute(ariaAttr) || "");
        }
        var mons = cal.rowsEl.querySelectorAll(".cal-mon");
        for (var j = 0; j < mons.length; j++) {
            var mon = mons[j];
            var mi = parseInt(mon.getAttribute("data-month"), 10);
            if (!(mi >= 0 && mi < 12)) continue;
            var full = (en ? I18N.en.months : I18N.hu.months)[mi];
            var abbr = (en ? I18N.en.monthsAbbr : I18N.hu.monthsAbbr)[mi];
            mon.setAttribute("data-full", full);
            mon.setAttribute("data-abbr", abbr);
            morphText(mon, mon.classList.contains("is-abbr") ? abbr : full, j);
        }
        var wds = cal.rowsEl.querySelectorAll(".cal-wd");
        for (var k = 0; k < wds.length; k++) {
            var wd = wds[k];
            morphText(wd, wd.getAttribute(en ? "data-en" : "data-hu"), k);
        }
        var todays = cal.rowsEl.querySelectorAll(".cal-today");
        for (var n = 0; n < todays.length; n++) {
            var tm = todays[n];
            morphText(tm, tm.getAttribute(en ? "data-en" : "data-hu"), n);
        }
        var btnTexts = cal.controlsEl ? cal.controlsEl.querySelectorAll(".cal-btn-text") : [];
        for (var b = 0; b < btnTexts.length; b++) {
            var bt = btnTexts[b];
            morphText(bt, bt.getAttribute(en ? "data-en" : "data-hu"), b);
        }
        if (cal.controlsEl) {
            var bs = cal.controlsEl.querySelectorAll(".cal-btn");
            for (var q = 0; q < bs.length; q++) {
                var isUp = bs[q].classList.contains("cal-btn--up");
                bs[q].setAttribute("aria-label", t[isUp ? "pastAria" : "nextAria"]);
            }
        }
    }

    // Egy szövegelem morph-ja (a fő morphSwap görbéje): kifakul, a
    // láthatatlan ablakban cserél, majd beülepedik. A delay az elem order-je
    // szerinti 68 ms lépés (a cellák/dátumok a fejléc után indulnak).
    function morphText(el, next, order) {
        if (!el || next === null || next === undefined) return;
        if (el.textContent === next) return;
        if (prefersReducedMotion() || document.hidden) {
            el.textContent = next;
            return;
        }
        if (el.getAnimations) el.getAnimations().forEach(function (a) { if (!a.transitionProperty) try { a.cancel(); } catch (e) {} });
        var delay = Math.min(order % (MORPH_MAX_DELAY + 1), MORPH_MAX_DELAY) * MORPH_STAGGER;
        var baseOp = parseFloat(getComputedStyle(el).opacity);
        if (!isFinite(baseOp)) baseOp = 1;
        var dy = morphDirY(calLang());
        var anim = el.animate([
            { opacity: baseOp, transform: "translateY(0)", offset: 0, easing: MORPH_EASE_OUT },
            { opacity: 0, transform: "translateY(" + dy.out + "em)", offset: MORPH_HOLD_START },
            { opacity: 0, transform: "translateY(" + dy.into + "em)", offset: MORPH_HOLD_END, easing: MORPH_EASE_IN },
            { opacity: baseOp, transform: "translateY(0)", offset: 1 }
        ], { duration: MORPH_DUR, delay: delay, fill: "both" });
        window.setTimeout(function () {
            if (el.isConnected) el.textContent = next;
        }, delay + Math.round(MORPH_DUR * MORPH_SWAP));
        anim.onfinish = function () { try { anim.cancel(); } catch (e) {} };
    }

    function calAfterSwap(main) {
        if (main && main.classList.contains("page-koncert")) attachCal(main);
        else calDetach();
    }

    // A mobil lista belépő-horgonya (cal.pastAnchor) az első felhasználói
    // mozdulatig él: a betűkészlet-érkezés utáni újraépítés újra a mai sorra
    // horgonyozzon, de ha a látogató már görgetett vagy sort nyitott, nem
    // húzzuk el alóla a nézetet. (A görgetés maga nem törli: a saját
    // scrollTo hívásunk is görgetést indít.)
    (function () {
        var clearAnchor = function () { cal.pastAnchor = false; };
        window.addEventListener("touchstart", clearAnchor, { passive: true, capture: true });
        window.addEventListener("wheel", clearAnchor, { passive: true, capture: true });
        window.addEventListener("keydown", clearAnchor, { passive: true, capture: true });
    })();

    var initialMain = document.querySelector("main.page-koncert");
    if (initialMain) attachCal(initialMain);

    // Betöltési belépő: normál látogatásnál azonnal; ?concert= deep linknél
    // a naptár adatának megérkezése után (a fenti hookok), biztonsági
    // időzítővel, ha a háló elakadna.
    if (concertParamIso() && /koncertek/.test(window.location.pathname)) {
        window.setTimeout(revealPage, 1500);
    } else {
        revealPage();
    }

    // ── Oldalváltás: csak a <main> cserélődik, a fejléc helyben marad ─────
    var SLUGS = ["koncertek", "projektek", "felvetelek", "eletrajz", "elerhetoseg"];
    var currentPath = window.location.pathname;
    var swapping = false;

    // Oldal-előtöltés: a menü kinyitásakor a többi oldal HTML-jét (fejléc +
    // váz) a háttérben letöltjük, így a menüpontra kattintáskor az új lap
    // azonnal rendelkezésre áll. A külön hálózatról érkező tartalom
    // (pl. concerts.json) továbbra is az oldal megnyitásakor töltődik.
    // A fejléc-egyeztető X-Requested-With szándékosan nincs rajta: a HTTP-
    // cache így közös a rendes navigációval (nincs dupla letöltés).
    var pagePrefetch = {};
    function prefetchPage(url) {
        if (pagePrefetch[url]) return pagePrefetch[url];
        var p = fetch(url).then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.text();
        }).then(function (html) {
            return { html: html };
        }).catch(function (err) {
            delete pagePrefetch[url];
            throw err;
        });
        pagePrefetch[url] = p;
        return p;
    }
    // A menü kinyitásakor minden menüpont előtöltése; egy-egy link felé
    // (pointerdown / touchstart / focus) csak az adott célponté.
    function prefetchOtherPages() {
        if (document.querySelector("main.page-admin")) return;
        var list = ["/"].concat(SLUGS.map(function (s) { return "/" + s + "/"; }));
        list.forEach(function (u) {
            if (u === currentPath) return;
            prefetchPage(u).catch(function () {});
        });
    }
    function prefetchOnIntent() {
        var evs = ["pointerdown", "touchstart", "focus"];
        evs.forEach(function (evName) {
            document.addEventListener(evName, function (event) {
                var link = event.target && event.target.closest
                    ? event.target.closest(".site-header a.home-btn, .site-header a.nav-cell, .m-page-grid a.m-quick")
                    : null;
                if (!link) return;
                if (link.getAttribute("data-nav") === "admin") return;
                if (document.querySelector("main.page-admin")) return;
                var href = link.getAttribute("href");
                if (!href || href.charAt(0) !== "/") return;
                var target = new URL(href, window.location.href);
                if (target.origin !== window.location.origin || target.pathname === currentPath) return;
                prefetchPage(target.pathname).catch(function () {});
            }, { passive: true });
        });
    }
    // Ha a lapváltás még nem kész, a menü addig vár (legfeljebb 1 s),
    // hogy a záródó panel már az új tartalmat takarja le.
    function afterSwapReady(p, fn) {
        var done = false;
        var go = function () { if (done) return; done = true; fn(); };
        if (!p || !p.then) { go(); return; }
        p.then(go, go);
        window.setTimeout(go, 2000);
    }

    function slugFromPath(pathname) {
        var match = /^\/([a-z]+)\//.exec(pathname);
        if (!match) return null;
        // Az /admin/ saját szlugot kap (nincs a főmenüben): ha a lapon van
        // data-nav="admin" cella (a bejelentkezett Admin menüpont), az lesz aktív.
        if (match[1] === "admin") return "admin";
        return SLUGS.indexOf(match[1]) !== -1 ? match[1] : null;
    }

    // Az aktuális aloldal menüpontja kap aria-current="page"-et: ettől a
    // stáblapja kirajzolva marad, amíg azon az oldalon vagyunk.
    function setActive(pathname, instant) {
        var slug = slugFromPath(pathname);
        var root = document.documentElement;
        if (instant) root.classList.add("no-stave-anim");
        document.querySelectorAll(".site-header .nav-cell").forEach(function (cell) {
            // a mobil menüben épp kifutó (is-arming / is-out) sort nem
            // bántjuk: az aria-current-et a startArm adja oda a handoverkor,
            // különben a swap pillanatában újraindulna a vonal-animáció.
            if (cell.closest(".m-menu") && (cell.classList.contains("is-arming") || cell.classList.contains("is-out"))) return;
            if (slug && cell.getAttribute("data-nav") === slug) {
                cell.setAttribute("aria-current", "page");
            } else {
                cell.removeAttribute("aria-current");
            }
        });
        if (instant) {
            // a transition nélküli állapot rögzüljön, mielőtt az osztály lekerül
            void root.offsetWidth;
            root.classList.remove("no-stave-anim");
        }
    }

    // ── Bejelentkezett Admin menüpont (minden lapon) ─────────────────────
    // GET /api/admin/session → {ok:true} esetén felépítjük: asztali vörös
    // sáv a .lang oszlop felső harmadában + 6. sor a mobil menüben.
    // Kijelentkezve semmi nem épül (a publikus lapok pixel-azonosak).
    // Az /admin/ lap a saját belépése után "admin:session" eseménnyel szól,
    // hogy a fejléc újratöltés nélkül is megkapja a sávot és a sort.
    var adminNavBusy = false;

    // Az admin-session állapot megosztása a helyben szerkesztővel
    // (inline-edit.js): null = még nem tudjuk, true/false = a
    // GET /api/admin/session (vagy az admin:session esemény) eredménye.
    var adminSessionState = null;
    var adminSessionListeners = [];
    function reportAdminSession(ok) {
        var v = ok === true;
        if (adminSessionState === v) return;
        adminSessionState = v;
        if (v) document.documentElement.setAttribute("data-admin", "1");
        else document.documentElement.removeAttribute("data-admin");
        adminSessionListeners.slice().forEach(function (fn) {
            try { fn(v); } catch (err) { /* ignore */ }
        });
        try {
            window.dispatchEvent(new CustomEvent("site:admin", { detail: { ok: v } }));
        } catch (err) { /* ignore */ }
    }

    // Publikus horog a helyben szerkesztőnek (inline-edit.js).
    window.RebiSite = {
        adminState: function () { return adminSessionState; },
        onAdmin: function (fn) {
            if (typeof fn !== "function") return;
            if (adminSessionState !== null) {
                try { fn(adminSessionState); } catch (err) { /* ignore */ }
            } else {
                adminSessionListeners.push(fn);
            }
        },
        lang: currentLang,
        applySection: function (name, section) {
            if (name === "altalanos") applyAltalanos(section);
            else if (name === "projektek") applyProjects(section);
            else if (name === "elerhetoseg") applyContact(section);
            else if (name === "felvetelek") applyFelvetelek(section);
            else if (name === "eletrajz") applyEletrajz(section);
            else if (name === "koncertek") applyConcerts(section);
        },
        applyConcerts: applyConcerts,
        closeOpenCalPanel: function () { if (cal.panelOpen) closeCalPanel(true); },
        layoutProjectBands: layoutProjectBands,
        layoutEletrajzBands: layoutEletrajzBands,
        buildAllGrids: buildAllGrids,
        finishMorph: finishMorph,
        unlockContactLinks: unlockContactLinks,
        relockContactLinks: relockContactLinks
    };

    // Kijelentkezés a fejléc Admin gombjának helyén (csak az /admin/ lapon,
    // bejelentkezve): POST /api/admin/logout → reload a login nézetre.
    function doAdminSignOut() {
        fetch("/api/admin/logout", { method: "POST", credentials: "same-origin", cache: "no-store" })
            .catch(function () { /* a reload a lényeg */ })
            .then(function () {
                window.dispatchEvent(new CustomEvent("admin:session", { detail: { ok: false } }));
                window.location.reload();
            });
    }

    function buildAdminNav(root) {
        if (!root) return false;
        var added = false;
        // Az /admin/ lapon bejelentkezve az Admin menüpont HELYÉN
        // Kijelentkezés gomb áll (a többi lapon marad az Admin link).
        var onAdmin = slugFromPath(window.location.pathname) === "admin";

        var langBox = root.querySelector(".lang");
        if (langBox && !langBox.querySelector(".admin-strip")) {
            var strip;
            if (onAdmin) {
                strip = document.createElement("button");
                strip.type = "button";
                strip.className = "admin-strip admin-strip--out";
                strip.setAttribute("aria-label", "Kijelentkezés");
                strip.textContent = "Kijelentkezés";
                strip.addEventListener("click", doAdminSignOut);
            } else {
                strip = document.createElement("a");
                strip.className = "admin-strip";
                strip.href = "/admin/";
                strip.setAttribute("aria-label", "Admin");
                strip.textContent = "Admin";
            }
            langBox.insertBefore(strip, langBox.firstChild);
            added = true;
        }

        var menu = root.querySelector(".m-menu");
        if (menu && !menu.querySelector(".m-row-admin")) {
            var move = document.createElement("div");
            move.className = "m-move m-move-admin";
            move.style.setProperty("--i", "6");
            var row;
            if (onAdmin) {
                row = document.createElement("button");
                row.type = "button";
                row.className = "nav-cell m-row m-row-admin m-row-admin--out";
                row.addEventListener("click", doAdminSignOut);
            } else {
                row = document.createElement("a");
                row.className = "nav-cell m-row m-row-admin";
                row.href = "/admin/";
                row.setAttribute("data-nav", "admin");
            }
            var rowIn = document.createElement("span");
            rowIn.className = "m-row-in";
            var word = document.createElement("span");
            word.className = "m-word";
            var label = document.createElement("span");
            label.className = "nav-label";
            label.textContent = onAdmin ? "Kijelentkezés" : "Admin";
            var staff = document.createElement("span");
            staff.className = "nav-staff";
            staff.setAttribute("aria-hidden", "true");
            for (var i = 0; i < 5; i++) staff.appendChild(document.createElement("i"));
            word.appendChild(label);
            word.appendChild(staff);
            rowIn.appendChild(word);
            row.appendChild(rowIn);
            move.appendChild(row);
            menu.appendChild(move);
            added = true;
        }
        if (added) setActive(window.location.pathname, true);
        return added;
    }

    // Kijelentkezve a site-on nincs admin bejárat (a belépés az /admin/ lap
    // saját űrlapján van); bejelentkezve az accent Admin sáv / sor jelenik meg.
    function ensureAdminNav() {
        if (adminNavBusy || !header) return;
        if (header.querySelector(".admin-strip") || header.querySelector(".m-row-admin")) {
            reportAdminSession(true);
            return;
        }
        adminNavBusy = true;
        fetch("/api/admin/session", { cache: "no-store", credentials: "same-origin" })
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function (data) {
                if (data && data.ok === true) {
                    buildAdminNav(header);
                    reportAdminSession(true);
                } else {
                    reportAdminSession(false);
                }
            })
            .catch(function () { reportAdminSession(false); })
            .then(function () { adminNavBusy = false; });
    }

    window.addEventListener("admin:session", function (event) {
        var detail = event && event.detail;
        if (!detail || !header) return;
        if (detail.ok) {
            buildAdminNav(header);
            reportAdminSession(true);
        } else if (detail.ok === false) {
            var strip = header.querySelector(".admin-strip");
            if (strip && strip.parentNode) strip.parentNode.removeChild(strip);
            var move = header.querySelector(".m-move-admin");
            if (move && move.parentNode) move.parentNode.removeChild(move);
            setActive(window.location.pathname, true);
            reportAdminSession(false);
        }
    });

    // A bejelentkezés állapota vált (pl. az /api/admin/session válasza a lap
    // betöltése után érkezik): a koncert-panel kuka gombja a pillanatnyi
    // állapot szerint épül, ezért a nyitott koncert-nézetet újraépítjük.
    window.addEventListener("site:admin", function (event) {
        var ok = !!(event && event.detail && event.detail.ok);
        // Bejelentkezve a kilépő/újratöltött nézet is a piszkozatot mutatja
        // (hero fókusz+nagyítás, projektfotók, szövegek) — a hidratálás még a
        // session-válasz előtt futhatott a szerverrel.
        if (ok && !document.documentElement.classList.contains("is-editing")) {
            applyAdminDraftSections();
        }
        if (!cal.main || !cal.main.isConnected) return;
        if (ok) {
            // Bejelentkezve a naptár a piszkozat koncertjeit mutatja (ha van
            // ilyen) — a panelen törölt koncert így újratöltés után is hiányzik.
            var dsec = adminDraftSection("koncertek");
            if (cal.loaded && dsec && Array.isArray(dsec.concerts)) {
                applyConcerts(dsec);
                return;
            }
            rebuildCal();
            return;
        }
        if (!document.querySelector(".cal-panel-del, .conc-del")) return;
        rebuildCal();
    });

    // ── Fejléc stáblap oldalváltáskor: ki (jobb horgony, fentről lefelé
    //    vízesésben), majd be (bal horgony, ugyanaz a lépés) ───────────────
    var STAVE_STEP = 68;
    var STAVE_DUR = 560;
    var staveTimers = [];

    function staveCells(slug) {
        if (!slug) return null;
        var cell = document.querySelector('.site-header .nav-cell[data-nav="' + slug + '"]');
        return cell ? cell.querySelectorAll(".nav-staff i") : null;
    }

    // A régi aktív cella vonalait kellő pillanatnyi szélességről húzzuk
    // vissza a jobb horgonnyal (a bal végük fut a jobb szél felé) — ugyanaz
    // a geometria, mint a mobil menü visszahúzódásánál. A cella
    // .is-stave-out osztálya kapja a WAAPI-animációt; a végén levesszük.
    function startStaveOut(slug) {
        var lines = staveCells(slug);
        if (!lines || !lines.length || prefersReducedMotion()) return;
        var cell = lines[0].closest(".nav-cell");
        var starts = [];
        for (var k = 0; k < lines.length; k++) {
            var cur = getComputedStyle(lines[k]).transform;
            var a = 1;
            if (cur && cur !== "none") {
                try { a = new DOMMatrixReadOnly(cur).a; } catch (err) { a = 1; }
            }
            starts.push(Math.max(0, Math.min(1, a)));
        }
        cell.classList.add("is-stave-out");
        // a régi CSS-átmenetet (ha még fut) levesszük, hogy a WAAPI
        // értéke érvényesüljön
        cell.classList.remove("is-stave-in");
        for (var i = 0; i < lines.length; i++) {
            var el = lines[i];
            if (el.getAnimations) el.getAnimations().forEach(function (a) { if (a.transitionProperty) try { a.cancel(); } catch (e) {} });
            el.style.transform = "";
            // HELYBEN húzódik vissza a jobb szél felé (jobb horgonnyal, csak
            // scaleX) — nem csúszik ki a következő menüpont cellájába.
            el.style.transformOrigin = "right center";
            try {
                el.animate(
                    [{ transform: "scaleX(" + starts[i].toFixed(4) + ")" },
                     { transform: "scaleX(0)" }],
                    { duration: STAVE_DUR, delay: i * STAVE_STEP, easing: "cubic-bezier(0.16, 0.66, 0.24, 1)", fill: "both" }
                );
            } catch (err) { /* ignore */ }
        }
        var clear = function () {
            for (var j = 0; j < lines.length; j++) {
                var el2 = lines[j];
                if (el2.getAnimations) el2.getAnimations().forEach(function (a) { if (!a.transitionProperty) try { a.cancel(); } catch (e) {} });
                el2.style.transformOrigin = "";
                el2.style.transform = "";
            }
            cell.classList.remove("is-stave-out");
        };
        var t = window.setTimeout(clear, 9 * STAVE_DUR + 900);
        staveTimers.push(t);
    }

    // Az új aktív cella vonalai a bal horgonnyal nőnek ki (balról jobbra,
    // 68 ms lépés, 560 ms). Ha egy vonal már ki van rajzolva (a cella fölött
    // állt a kurzor — a hover-transition már kivitte 1-re), nem indítunk
    // újra 0-ról: a jelenlegi scaleX-értékről folytatjuk (vagy kihagyjuk,
    // ha már 1-en áll). Hideg kattintásnál 0-ról indul a 68 ms-os kaszkád.
    // Az `opts.fromZero` a betöltéskori intro (aria-current már az HTML-ben).
    function readStaveScales(lines) {
        var out = [];
        for (var k = 0; k < lines.length; k++) {
            var cur = getComputedStyle(lines[k]).transform;
            var a = 1;
            if (cur && cur !== "none") {
                try { a = new DOMMatrixReadOnly(cur).a; } catch (err) { a = 0; }
            }
            out.push(Math.max(0, Math.min(1, a)));
        }
        return out;
    }

    function startStaveIn(slug, opts) {
        var lines = staveCells(slug);
        if (!lines || !lines.length || prefersReducedMotion()) return;
        var cell = lines[0].closest(".nav-cell");
        var fromZero = !!(opts && opts.fromZero);
        var starts = fromZero ? [] : readStaveScales(lines);
        cell.classList.remove("is-stave-out");
        cell.classList.add("is-stave-in");
        for (var i = 0; i < lines.length; i++) {
            var from = fromZero ? 0 : starts[i];
            if (!(from >= 0)) from = 0;
            if (from >= 0.99) continue;   // már kirajzolva: nincs ismétlés
            var el = lines[i];
            if (el.getAnimations) el.getAnimations().forEach(function (a) { if (a.transitionProperty) try { a.cancel(); } catch (e) {} });
            el.style.transformOrigin = "left center";
            try {
                el.animate(
                    [{ transform: "scaleX(" + from.toFixed(4) + ")" }, { transform: "scaleX(1)" }],
                    { duration: STAVE_DUR, delay: i * STAVE_STEP, easing: "cubic-bezier(0.16, 0.66, 0.24, 1)", fill: "both" }
                );
            } catch (err) { /* ignore */ }
        }
        var clear = function () {
            for (var j = 0; j < lines.length; j++) {
                var el2 = lines[j];
                if (el2.getAnimations) el2.getAnimations().forEach(function (a) { if (!a.transitionProperty) try { a.cancel(); } catch (e) {} });
                el2.style.transformOrigin = "";
            }
            cell.classList.remove("is-stave-in");
        };
        var t = window.setTimeout(clear, 9 * STAVE_DUR + 900);
        staveTimers.push(t);
    }

    function swapContent(url, push) {
        if (swapping || url === currentPath) return null;
        var current = document.querySelector("main.page");
        if (!current) { window.location.href = url; return null; }

        swapping = true;
        var oldSlug = slugFromPath(currentPath);
        var reduceMotion = window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        var outMs = reduceMotion ? 0 : 190;

        // Ha már előtöltöttük (a menü nyitásakor), innen azonnal jön.
        // A régi tartalom addig LÁTHATÓ marad: a kilépő fade csak akkor
        // indul, amikor az új lap HTML-je már megérkezett, így lassú hálón
        // sem üresedik ki a lap (nincs „vanília blank") a várakozás alatt.
        var request = prefetchPage(url).then(function (r) { return r.html; });

        return request.then(function (html) {
            if (reduceMotion || !outMs) return html;
            current.classList.add("is-leaving");
            return new Promise(function (resolve) { setTimeout(resolve, outMs); }).then(function () { return html; });
        }).then(function (html) {
                var doc = new DOMParser().parseFromString(html, "text/html");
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

                // Stáblap-koreográfia oldalváltáskor: a régi aktív menüpont
                // vonalai VISSZAHÚZÓDNAK (jobb horgonnyal, fentről lefelé
                // vízesésben), majd az új aktív vonalai KIRAJOZÓDNAK —
                // ugyanaz a minta, mint a mobil menüben. Korábban az
                // aria-current azonnal elkerült, a target jelen meg a
                // transition-ablakban animálódott: a régi vonalak jobbra
                // nőttek, majd egy pillanat alatt eltűntek („blink").
                startStaveOut(oldSlug);
                current.replaceWith(imported);
                currentPath = url;
                if (push) window.history.pushState({}, "", urlForLang(url));
                // Az új aktív cella vonalai: a startStaveIn MÉG az
                // aria-current beállítása előtt olvassa a jelenlegi
                // scaleX-eket (hover közben kattintott cella vonalai már
                // állhatnak 1-en) — a hideg kattintás 0-ról indul.
                var nextSlug = slugFromPath(url);
                startStaveIn(nextSlug);
                setActive(url, true);
                applyLanguage(currentLang(), false);
                buildAllGrids();
                hydrateContent();
                calAfterSwap(imported);
                window.scrollTo(0, 0);

                // A fókuszt az új tartalomra tesszük, hogy a képernyőolvasó
                // bejelentse az oldalváltást (és az sr-only h1-et felolvassa).
                if (!imported.hasAttribute("tabindex")) imported.setAttribute("tabindex", "-1");
                try { imported.focus({ preventScroll: true }); } catch (err) { imported.focus(); }

                // A belépő-újrarajzolást kényszerítő reflow csak a látható
                // (desktop) main-nél kell; keskeny nézetben a main
                // display:none, így fölösleges layout-flush lenne épp a
                // záró animáció közben.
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

    // Projektek (keskeny): akkordeon. Egyszerre egy nyitott, betöltéskor
    // minden zárva; a gomb a sor (cím + kép), a panel a szövegtömb.
    document.addEventListener("click", function (event) {
        var btn = event.target && event.target.closest ? event.target.closest(".m-proj-head") : null;
        if (!btn) return;
        var item = btn.closest(".m-proj-item");
        if (!item || !item.parentElement) return;
        var open = !item.classList.contains("is-open");
        var close = function (el) {
            el.classList.remove("is-open");
            var b = el.querySelector(".m-proj-head");
            var p = el.querySelector(".m-proj-panel");
            if (b) b.setAttribute("aria-expanded", "false");
            if (p) { p.setAttribute("inert", ""); p.setAttribute("aria-hidden", "true"); }
        };
        var others = item.parentElement.querySelectorAll(".m-proj-item.is-open");
        for (var i = 0; i < others.length; i++) if (others[i] !== item) close(others[i]);
        var panel = item.querySelector(".m-proj-panel");
        item.classList.toggle("is-open", open);
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        if (panel) {
            if (open) { panel.removeAttribute("inert"); panel.setAttribute("aria-hidden", "false"); }
            else { panel.setAttribute("inert", ""); panel.setAttribute("aria-hidden", "true"); }
        }
        if (open) scrollOpenedRowIntoPlace(btn, panel);
    });

    // Elérhetőség (keskeny): soronkénti csúszógomb. A gomb (E-mail / Telefon)
    // kattintásra a sor másik felére csúszik (CSS transform, a .is-open
    // osztály), alóla előkerül a link. A gomb valódi <button>: az Enter/Space
    // kattintást vált ki, az aria-expanded itt követi az állapotot; a zárva
    // lévő link `inert` (nem fókuszálható, nem olvassa fel a képernyőolvasó).
    // Delegált figyelő: oldalváltás (main cseréje) után is működik.
    document.addEventListener("click", function (event) {
        var slab = event.target && event.target.closest
            ? event.target.closest(".page-elerhetoseg .c-slab")
            : null;
        if (!slab) return;
        var toggle = slab.closest(".c-toggle");
        if (!toggle) return;
        var open = !toggle.classList.contains("is-open");
        var reveal = toggle.querySelector(".c-reveal");
        toggle.classList.toggle("is-open", open);
        slab.setAttribute("aria-expanded", open ? "true" : "false");
        if (reveal) {
            if (open) reveal.removeAttribute("inert");
            else reveal.setAttribute("inert", "");
        }
    });

    document.addEventListener("click", function (event) {
        if (event.defaultPrevented || event.button !== 0 ||
            event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var link = event.target && event.target.closest
            ? event.target.closest(".site-header a.home-btn, .site-header a.nav-cell, .m-page-grid a.m-quick")
            : null;
        if (!link || (link.target && link.target !== "_self")) return;
        if (link.getAttribute("data-nav") === "admin") return;
        if (document.querySelector("main.page-admin")) return;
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

    setActive(window.location.pathname, true);
    ensureAdminNav();
    hydrateTheme();
    prefetchOnIntent();
    // Keskeny nézet: a menü gombja / a menü nyitása előtt a linkekre mutatás
    // (pointerdown / touchstart / focus) előtölti a céloldalt — azonnali
    // kattintásra is; a menü kinyitása pedig mindet.
    // Betöltéskor az aktuális oldal stáblapja balról jobbra kirajzolódik
    // (ha nem mobil és nincs csökkentett mozgás). Oldalon belüli váltáskor
    // ez nem fut le újra — csak a tényleges betöltéskor.
    (function staveIntro() {
        if (isNarrow() || prefersReducedMotion()) return;
        var s = slugFromPath(window.location.pathname);
        // Betöltéskor az aktív cella aria-current-je már a HTML-ben van,
        // ezért a CSS-transzform már 1-en áll: az intro explicit 0-ról indul.
        if (s) startStaveIn(s, { fromZero: true });
    })();
})();
