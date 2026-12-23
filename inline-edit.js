"use strict";
// ── Helyben szerkesztő a nyilvános lapokon (bejelentkezett admin) ─────────
// A fejléc „Szerkesztés” gombját és a munkasávot a main.js admin-session
// állapota (window.RebiSite.onAdmin) után injektálja — kijelentkezve semmi
// nem épül (a publikus lap pixel-azonos marad). A szerkeszthető elemek a
// hidratálás után data-edit attribútumot kapnak: az érték a /admin/ content
// modelljének JSON útvonala. A piszkozat ugyanaz a localStorage kulcs és
// alak, mint az /admin/ lapé ({v:1, content, savedAt}) — egy draft, két
// felület. Publikálás: POST /api/admin/publish {content}.
(function () {
    if (/^\/admin(\/|$)/.test(window.location.pathname)) return;
    var header = document.querySelector(".site-header");
    if (!header) return;
    var api = window.RebiSite;
    if (!api) return;

    var DRAFT_KEY = "rebi_admin_draft_v1";
    var YT_RE = /^[A-Za-z0-9_-]{11}$/;
    var root = document.documentElement;

    var state = {
        editing: false,
        authed: false,
        server: null,
        serverJson: "",
        model: null,
        dirty: false,
        status: "saved",      // saved | draft | published
        message: "",
        publishing: false,
        active: null,
        loadToken: 0
    };

    var fab = null;
    var editCluster = null;
    var publishFab = null;
    var publishStoredBusy = false;
    var bar = null;
    var barRefs = {};

    // ── /koncertek/: szerkesztő nézet a naptár helyett ───────────────────
    // Szerkesztés módban (html.is-editing) a naptár rejtve (CSS), a <main>-
    // ben megjelenik az #e-konc-edit host: ugyanaz a mester–részlet
    // koncert-szerkesztő, mint az /admin/ Koncertek fülén
    // (concerts-editor.js → window.RebiConcertsEditor). A host csak edit
    // módban létezik; kijelentkezve / kilépve semmi nem marad a DOM-ban.
    var concEditor = null;

    function isKoncertsPage() {
        var m = document.querySelector("main.page.page-koncert");
        return !!(m && m.querySelector(".cal"));
    }

    function unmountConcertsEditor() {
        if (!concEditor) return;
        var h = concEditor;
        concEditor = null;
        if (h.api && typeof h.api.destroy === "function") {
            try { h.api.destroy(); } catch (err) { /* ignore */ }
        }
        if (h.host && h.host.parentNode) h.host.parentNode.removeChild(h.host);
    }

    // Edit módban a /koncertek/ lapon a szerkesztő nézetet mountolja (a
    // state.model.koncertek szekcióra), minden más esetben lebontja.
    function syncConcertsEditor() {
        if (!state.editing || !state.model || !isKoncertsPage() || !window.RebiConcertsEditor) {
            unmountConcertsEditor();
            return;
        }
        var sec = state.model.koncertek;
        if (!isObj(sec) || !Array.isArray(sec.concerts)) {
            unmountConcertsEditor();
            return;
        }
        var mainEl = document.querySelector("main.page.page-koncert");
        if (!mainEl) { unmountConcertsEditor(); return; }
        if (concEditor && concEditor.host.parentNode === mainEl && concEditor.host.isConnected) return;
        unmountConcertsEditor();
        var host = document.createElement("div");
        host.id = "e-konc-edit";
        host.className = "e-konc adm-scope";
        host.setAttribute("role", "region");
        host.setAttribute("aria-label", tr("Koncertek szerkesztése", "Edit concerts"));
        mainEl.appendChild(host);
        if (!isObj(state.concUi)) {
            state.concUi = {
                selectedConcert: null, concertFilter: "all",
                concertQuery: "", concertDetailOpen: false
            };
        }
        var handle = window.RebiConcertsEditor.mount(host, {
            model: sec,
            ui: state.concUi,
            onChange: onModelChanged
        });
        concEditor = { host: host, api: handle };
    }

    // ── Admin kuka a nyilvános koncert-panelen (main.js → ide hív) ───────
    // A /koncertek/ koncert-panelének (asztal .cal-panel, mobil .k-panel)
    // kuka gombja „?” megerősítés után töröl: a koncertet a draft
    // koncertek.concerts listájából splice-olja, a piszkozatot menti, és a
    // naptárat/listát a modellel újrarendeli (api.applyConcerts).
    //  - szerkesztés módban az élő state.model-ből;
    //  - csak bejelentkezve (nézet módban, ahol nincs state.model): a szerver
    //    tartalom + a mentett piszkozat betöltése, splice, piszkozat mentése.
    function stableJson(v) {
        if (Array.isArray(v)) return "[" + v.map(stableJson).join(",") + "]";
        if (isObj(v)) {
            return "{" + Object.keys(v).sort().map(function (k) {
                return JSON.stringify(k) + ":" + stableJson(v[k]);
            }).join(",") + "}";
        }
        return JSON.stringify(v === undefined ? null : v);
    }

    function findConcertIndex(list, item) {
        if (!Array.isArray(list) || !isObj(item)) return -1;
        var i = list.indexOf(item);
        if (i >= 0) return i;
        var want = stableJson(item);
        for (var k = 0; k < list.length; k++) {
            if (isObj(list[k]) && stableJson(list[k]) === want) return k;
        }
        // Tartalmi egyezés (ha valamelyik oldal normalizálta a rekordot).
        var fields = ["date", "time", "title", "city", "place"];
        for (i = 0; i < list.length; i++) {
            var e = list[i];
            if (!isObj(e)) continue;
            var same = true;
            for (var j = 0; j < fields.length; j++) {
                var f = fields[j];
                if (String(e[f] == null ? "" : e[f]).trim() !== String(item[f] == null ? "" : item[f]).trim()) {
                    same = false;
                    break;
                }
            }
            if (same) return i;
        }
        return -1;
    }

    function deleteConcertFromPanel(item) {
        if (!state.authed || !isObj(item)) return Promise.resolve(false);
        function spliceModel(model) {
            if (!isObj(model) || !isObj(model.koncertek) || !Array.isArray(model.koncertek.concerts)) return false;
            var list = model.koncertek.concerts;
            var idx = findConcertIndex(list, item);
            if (idx < 0) return false;
            list.splice(idx, 1);
            return true;
        }
        if (state.editing && state.model) {
            if (!spliceModel(state.model)) return Promise.resolve(false);
            onModelChanged();
            if (api.applyConcerts) api.applyConcerts(state.model.koncertek);
            return Promise.resolve(true);
        }
        return fetch("/api/admin/content", { credentials: "same-origin", cache: "no-store" })
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function (data) {
                if (!state.authed || state.editing) return false;
                var server = normalizeModel(clone(data));
                var serverJson = JSON.stringify(server);
                var stored = readStoredDraft();
                var model = stored ? normalizeModel(clone(stored)) : clone(server);
                if (!spliceModel(model)) return false;
                if (JSON.stringify(model) === serverJson) removeStoredDraft();
                else writeStoredDraft(model);
                if (api.applyConcerts) api.applyConcerts(model.koncertek);
                return true;
            })
            .catch(function (err) {
                try { console.warn("concert delete:", err); } catch (e) { /* ignore */ }
                return false;
            });
    }

    // ── /felvetelek/: szerkesztő nézet a felvétel-sávok helyett ───────────
    // Szerkesztés módban (html.is-editing) a felvétel-sávok rejtve (CSS), a
    // <main>-ben megjelenik az #e-felv-edit host: ugyanaz a mester–részlet
    // felvétel-szerkesztő, mint az /admin/ Felvételek fülén
    // (recordings-editor.js → window.RebiRecordingsEditor). A host csak edit
    // módban létezik; kijelentkezve / kilépve semmi nem marad a DOM-ban.
    var recEditor = null;

    function isFelvetelekPage() {
        return !!document.querySelector("main.page.page-felvetelek");
    }

    function unmountRecordingsEditor() {
        if (!recEditor) return;
        var h = recEditor;
        recEditor = null;
        if (h.api && typeof h.api.destroy === "function") {
            try { h.api.destroy(); } catch (err) { /* ignore */ }
        }
        if (h.host && h.host.parentNode) h.host.parentNode.removeChild(h.host);
    }

    function syncRecordingsEditor() {
        if (!state.editing || !state.model || !isFelvetelekPage() || !window.RebiRecordingsEditor) {
            unmountRecordingsEditor();
            return;
        }
        var sec = state.model.felvetelek;
        if (!isObj(sec) || !Array.isArray(sec.items)) {
            unmountRecordingsEditor();
            return;
        }
        var mainEl = document.querySelector("main.page.page-felvetelek");
        if (!mainEl) { unmountRecordingsEditor(); return; }
        if (recEditor && recEditor.host.parentNode === mainEl && recEditor.host.isConnected) return;
        unmountRecordingsEditor();
        var host = document.createElement("div");
        host.id = "e-felv-edit";
        host.className = "e-felv adm-scope";
        host.setAttribute("role", "region");
        host.setAttribute("aria-label", tr("Felvételek szerkesztése", "Edit recordings"));
        mainEl.appendChild(host);
        if (!isObj(state.felvUi)) {
            state.felvUi = { selectedFelvetel: null, felvetelDetailOpen: false };
        }
        var handle = window.RebiRecordingsEditor.mount(host, {
            model: sec,
            ui: state.felvUi,
            onChange: onModelChanged
        });
        recEditor = { host: host, api: handle };
    }

    // ── Főoldal hero kép (Card 2): panel + feltöltés ─────────────────────
    var HERO_DEFAULT = {
        src: "/assets/photos/0328.jpg",
        focus: "50% 0%",
        zoom: 1,
        alt: { hu: "Pethő Rebeka fuvolával", en: "Pethő Rebeka with her flute" }
    };
    var HERO_FOCUS_RE = /^\d{1,3}% \d{1,3}%$/;
    var HERO_MAX_SIDE = 1600;
    var HERO_JPEG_Q = 0.82;
    var HERO_MAX_BYTES = 1536 * 1024;
    // Nagyítás (hero.zoom / projektek[i].photoZoom): 1–3, 2 tizedes, default 1.
    function normPhotoZoom(v) {
        var n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
        if (!isFinite(n)) return 1;
        n = Math.round(n * 100) / 100;
        if (n < 1) n = 1;
        if (n > 3) n = 3;
        return n;
    }
    function formatZoom(z) { return normPhotoZoom(z).toFixed(2) + "×"; }
    var HERO_DRAG_THRESHOLD = 5;
    var heroPanel = null;
    var heroFileInput = null;
    var heroRefs = {};
    var heroUploading = false;
    var heroDrag = null;
    // A húzás után a böngésző saját kattintása (a felengedés pontján) ne
    // nyisson fájlválasztót: ezt a {x, y, t} rekord nyeli el. Egy ÚJ
    // pointerdown (bármely új kattintás/tap) azonnal törli.
    var heroDragClickSuppress = null;
    // /projektek/ fotó drag + zoom csík (az aktív fotón) — ugyanaz a minta,
    // de a modell-út projektek[i].photoFocus / photoZoom.
    var PROJECT_DRAG_THRESHOLD = 5;
    var projectDrag = null;
    var projectDragClickSuppress = null;
    var projectZoomUi = null;

    // ── Nyelv + apró segédek ─────────────────────────────────────────────
    function lang() {
        var l = api.lang ? api.lang() : document.documentElement.getAttribute("data-lang");
        return l === "en" ? "en" : "hu";
    }
    function tr(hu, en) { return lang() === "en" ? en : hu; }
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

    function getPath(obj, path) {
        var parts = path.split(".");
        var cur = obj;
        for (var i = 0; i < parts.length; i++) {
            if (cur === null || cur === undefined) return undefined;
            cur = cur[parts[i]];
        }
        return cur;
    }
    function setPath(obj, path, value) {
        var parts = path.split(".");
        var cur = obj;
        for (var i = 0; i < parts.length - 1; i++) {
            var k = parts[i];
            if (!isObj(cur[k]) && !Array.isArray(cur[k])) {
                cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
            }
            cur = cur[k];
        }
        cur[parts[parts.length - 1]] = value;
    }

    // ── Piszkozat (ugyanaz a kulcs és alak, mint az admin/admin.js-é) ────
    function validDraftContent(c) {
        if (!isObj(c)) return false;
        if (!isObj(c.altalanos)) return false;
        if (!Array.isArray(c.projektek)) return false;
        if (!isObj(c.elerhetoseg)) return false;
        if (!isObj(c.koncertek) || !Array.isArray(c.koncertek.concerts)) return false;
        return true;
    }
    function normalizeModel(c) {
        if (!isObj(c)) c = {};
        if (!isObj(c.altalanos)) c.altalanos = {};
        if (!isObj(c.altalanos.intro)) c.altalanos.intro = {};
        if (typeof c.altalanos.intro.hu !== "string") c.altalanos.intro.hu = "";
        if (typeof c.altalanos.intro.en !== "string") c.altalanos.intro.en = "";
        // Régi piszkozat / régi fájl (hero nélkül): az alapérték tölti ki.
        if (!isObj(c.altalanos.hero)) c.altalanos.hero = clone(HERO_DEFAULT);
        var hero = c.altalanos.hero;
        if (typeof hero.src !== "string" || !hero.src) hero.src = HERO_DEFAULT.src;
        if (typeof hero.focus !== "string" || !HERO_FOCUS_RE.test(hero.focus)) hero.focus = HERO_DEFAULT.focus;
        hero.zoom = normPhotoZoom(hero.zoom);
        if (!isObj(hero.alt)) hero.alt = clone(HERO_DEFAULT.alt);
        if (typeof hero.alt.hu !== "string") hero.alt.hu = HERO_DEFAULT.alt.hu;
        if (typeof hero.alt.en !== "string") hero.alt.en = HERO_DEFAULT.alt.en;
        if (!Array.isArray(c.projektek)) c.projektek = [];
        c.projektek = c.projektek.map(function (p) {
            p = isObj(p) ? p : {};
            return {
                title: typeof p.title === "string" ? p.title : "",
                sub: typeof p.sub === "string" ? p.sub : "",
                desc: typeof p.desc === "string" ? p.desc : "",
                members: Array.isArray(p.members)
                    ? p.members.filter(function (m) { return typeof m === "string" && m.length; })
                    : [],
                title_en: typeof p.title_en === "string" ? p.title_en : "",
                sub_en: typeof p.sub_en === "string" ? p.sub_en : "",
                desc_en: typeof p.desc_en === "string" ? p.desc_en : "",
                members_en: Array.isArray(p.members_en)
                    ? p.members_en.filter(function (m) { return typeof m === "string" && m.length; })
                    : [],
                photo: typeof p.photo === "string" ? p.photo : "",
                photoFocus: typeof p.photoFocus === "string" && HERO_FOCUS_RE.test(p.photoFocus.trim())
                    ? p.photoFocus.trim()
                    : "50% 20%",
                photoZoom: normPhotoZoom(p.photoZoom),
                photoShort: p.photoShort === true
            };
        });
        // Elérhetőség: {email, phone, socials:[{name, url}]} (max 4) — a régi
        // {instagram, facebook} piszkozatot socials listára migráljuk.
        if (!isObj(c.elerhetoseg)) c.elerhetoseg = {};
        var con = c.elerhetoseg;
        if (typeof con.email !== "string") con.email = "";
        if (typeof con.phone !== "string") con.phone = "";
        if (!Array.isArray(con.socials)) {
            var legacySocials = [];
            if (typeof con.instagram === "string" && con.instagram) legacySocials.push({ name: "Instagram", url: con.instagram });
            if (typeof con.facebook === "string" && con.facebook) legacySocials.push({ name: "Facebook", url: con.facebook });
            con.socials = legacySocials;
        }
        con.socials = con.socials.filter(isObj).slice(0, 4).map(function (s) {
            return {
                name: typeof s.name === "string" ? s.name : "",
                url: typeof s.url === "string" ? s.url : ""
            };
        });
        delete con.instagram;
        delete con.facebook;
        if (!isObj(c.felvetelek)) c.felvetelek = { items: [] };
        if (!Array.isArray(c.felvetelek.items)) c.felvetelek.items = [];
        c.felvetelek.items = c.felvetelek.items.map(function (it) {
            it = isObj(it) ? it : {};
            var t = isObj(it.title) ? it.title : {};
            return {
                video: typeof it.video === "string" ? it.video : "",
                title: {
                    hu: typeof t.hu === "string" ? t.hu : "",
                    en: typeof t.en === "string" ? t.en : ""
                }
            };
        });
        // Életrajz: {sections:[...]} — a régi {items:[]} alakból sections: []
        // lesz; minden szekció/mező alapértelmezett (title/text/list).
        var ele = isObj(c.eletrajz) ? c.eletrajz : {};
        var eleSections = Array.isArray(ele.sections) ? ele.sections : [];
        c.eletrajz = {
            sections: eleSections.map(function (s) {
                s = isObj(s) ? s : {};
                var t = isObj(s.title) ? s.title : {};
                var tx = isObj(s.text) ? s.text : {};
                var l = isObj(s.list) ? s.list : {};
                var lt = isObj(l.title) ? l.title : {};
                var items = Array.isArray(l.items) ? l.items : [];
                return {
                    title: {
                        hu: typeof t.hu === "string" ? t.hu : "",
                        en: typeof t.en === "string" ? t.en : ""
                    },
                    text: {
                        hu: typeof tx.hu === "string" ? tx.hu : "",
                        en: typeof tx.en === "string" ? tx.en : ""
                    },
                    list: {
                        title: {
                            hu: typeof lt.hu === "string" ? lt.hu : "",
                            en: typeof lt.en === "string" ? lt.en : ""
                        },
                        items: items.map(function (it) {
                            it = isObj(it) ? it : {};
                            return {
                                label: typeof it.label === "string" ? it.label : "",
                                hu: typeof it.hu === "string" ? it.hu : "",
                                en: typeof it.en === "string" ? it.en : ""
                            };
                        })
                    }
                };
            })
        };
        if (!isObj(c.koncertek)) c.koncertek = {};
        if (!Array.isArray(c.koncertek.concerts)) c.koncertek.concerts = [];
        c.koncertek.concerts = c.koncertek.concerts.map(function (cc) {
            if (!isObj(cc)) return cc;
            cc.photoZoom = normPhotoZoom(cc.photoZoom);
            return cc;
        });
        return c;
    }
    function readStoredDraft() {
        try {
            var raw = window.localStorage.getItem(DRAFT_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            var content = parsed && parsed.content;
            if (!validDraftContent(content)) return null;
            return content;
        } catch (err) {
            return null;
        }
    }
    function writeStoredDraft(content) {
        try {
            window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
                v: 1, content: content, savedAt: Date.now()
            }));
        } catch (err) { /* quota / privát mód: csendben */ }
    }
    function removeStoredDraft() {
        try { window.localStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
    }

    // ── Mezőtérkép (data-edit attribútumok a hydration után) ─────────────
    function setField(el, path, kind, multiline, max, bilingualBase) {
        if (!el) return;
        el.setAttribute("data-edit", path);
        if (kind && kind !== "text") el.setAttribute("data-edit-kind", kind);
        else el.removeAttribute("data-edit-kind");
        if (multiline) el.setAttribute("data-edit-multiline", "1");
        else el.removeAttribute("data-edit-multiline");
        if (max) el.setAttribute("data-edit-max", String(max));
        else el.removeAttribute("data-edit-max");
        if (bilingualBase) el.setAttribute("data-edit-base", bilingualBase);
        else el.removeAttribute("data-edit-base");
    }

    function validFelvetelIndices(items) {
        var out = [];
        if (!Array.isArray(items)) return out;
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (it && isObj(it) && typeof it.video === "string" && YT_RE.test(it.video)) out.push(i);
        }
        return out;
    }

    // A nyelvváltó szerkesztés módban fordítás-váltó is: EN nézetben a
    // *_en mezőket köti (title_en / sub_en / desc_en / members_en), magyar
    // nézetben a magyar mezőket. A data-edit-base a magyar (fallback) útvonal,
    // így a hiányzó EN fordítás placeholder-e a magyar szöveget mutatja.
    function bindProject(item, index, mobile, L) {
        if (!item) return;
        var en = L === "en";
        var base = "projektek." + index;
        function bind(sel, field, kind, multiline, max) {
            var el = item.querySelector(sel);
            if (!el) return;
            var huPath = base + "." + field;
            setField(el, en ? huPath + "_en" : huPath, kind, multiline, max, en ? huPath : null);
        }
        if (mobile) {
            bind(".m-proj-title", "title", "text", false, 120);
            bind(".m-proj-sub", "sub", "text", false, 120);
            bind(".m-proj-desc", "desc", "text", true, 3000);
            bind(".m-proj-members", "members", "members", false, 0);
        } else {
            bind(".p-title", "title", "text", false, 120);
            bind(".p-sub", "sub", "text", false, 120);
            bind(".p-desc", "desc", "text", true, 3000);
            bind(".p-members", "members", "members", false, 0);
        }
    }

    function bindAll() {
        if (!state.authed) return;
        var main = document.querySelector("main.page");
        if (!main) return;
        var L = lang();

        // /: a két másolat (asztali .hero-intro, mobil .m-cell.m-intro)
        // ugyanazt az egy altalanos.intro.<lang> mezőt szerkeszti.
        main.querySelectorAll(".hero-intro, .m-cell.m-intro").forEach(function (el) {
            setField(el, "altalanos.intro." + L, "text", true, 3000, "altalanos.intro");
        });

        // /projektek/: asztali .p-item és mobil .m-proj-item — a nyelvváltó
        // szerkesztés módban a fordításra vált (HU mező ↔ *_en mező).
        var dItems = main.querySelectorAll(".p-list .p-item");
        for (var i = 0; i < dItems.length; i++) bindProject(dItems[i], i, false, L);
        var mItems = main.querySelectorAll(".m-proj-grid .m-proj-item");
        for (var j = 0; j < mItems.length; j++) bindProject(mItems[j], j, true, L);

        // /felvetelek/: .rec-title (asztal) és .m-rec-title (mobil) — a
        // látható elemek a valid-videós tételek szerint indexelődnek.
        var filtered = state.model && state.model.felvetelek
            ? validFelvetelIndices(state.model.felvetelek.items)
            : null;
        [".page-felvetelek .r-page .rec-title", ".page-felvetelek .m-page .m-rec-title"].forEach(function (sel) {
            var nodes = main.querySelectorAll(sel);
            for (var k = 0; k < nodes.length; k++) {
                var mi = filtered ? filtered[k] : k;
                if (mi === undefined) continue;
                setField(nodes[k], "felvetelek.items." + mi + ".title." + L, "text", false, 160,
                    "felvetelek.items." + mi + ".title");
            }
        });

        // /eletrajz/: szekciók — kicker címe és a bekezdés inline szerkeszthető.
        // A lista (cím + elemek) NEM data-edit mező: szerkesztés módban a
        // lista-oszlopra kattintva a per-item lista-szerkesztő panel nyílik
        // (openListEditor). Az asztali .e-item és a mobil .e-m-item ugyanazt
        // a modell-útvonalat szerkeszti (azonos index-sorrend).
        function bindEletrajzItem(item, index) {
            if (!item) return;
            var base = "eletrajz.sections." + index;
            setField(item.querySelector(".e-ktitle"), base + ".title." + L, "text", false, 120,
                base + ".title");
            setField(item.querySelector(".e-body"), base + ".text." + L, "text", true, 3000,
                base + ".text");
        }
        var eDesk = main.querySelectorAll(".e-list .e-item");
        for (var ei = 0; ei < eDesk.length; ei++) bindEletrajzItem(eDesk[ei], ei);
        var eMob = main.querySelectorAll(".e-m-list .e-m-item");
        for (var ej = 0; ej < eMob.length; ej++) bindEletrajzItem(eMob[ej], ej);
        // A lista-oszlop csak szerkesztés módban kattintható (role=button,
        // tabindex=0); kilépve / nem szerkesztve a publikus DOM tiszta marad.
        main.querySelectorAll(".page-eletrajz .e-col-list").forEach(function (col) {
            if (state.editing) {
                col.setAttribute("role", "button");
                col.setAttribute("tabindex", "0");
                col.setAttribute("aria-label", tr("Lista szerkesztése", "Edit list"));
            } else {
                col.removeAttribute("role");
                col.removeAttribute("tabindex");
                col.removeAttribute("aria-label");
            }
        });

        // /elerhetoseg/: e-mail, telefon (nem nyelvfüggő); közösségi linkek:
        // a név (a látható felirat) és az URL (a név alatti apró sor) — a
        // socials tömbből, index szerint (data-social-index).
        // Szerkesztő módban a .c-link href-je némított (data-href-ben él), ezért
        // a data-href-re is illesztünk, hogy a mező bekötése ne szakadjon el.
        main.querySelectorAll('.page-elerhetoseg a.c-link[href^="mailto:"] .c-val, .page-elerhetoseg a.c-link[data-href^="mailto:"] .c-val').forEach(function (el) {
            setField(el, "elerhetoseg.email", "text", false, 200);
        });
        main.querySelectorAll('.page-elerhetoseg a.c-link[href^="tel:"] .c-val, .page-elerhetoseg a.c-link[data-href^="tel:"] .c-val').forEach(function (el) {
            setField(el, "elerhetoseg.phone", "text", false, 60);
        });
        main.querySelectorAll(".page-elerhetoseg .c-soc[data-social-index]").forEach(function (box) {
            var si = box.getAttribute("data-social-index");
            if (!/^\d+$/.test(si)) return;
            setField(box.querySelector(".c-soc-name"), "elerhetoseg.socials." + si + ".name", "text", false, 40);
            setField(box.querySelector(".c-soc-url"), "elerhetoseg.socials." + si + ".url", "url", false, 400);
        });
    }

    function clearEditAttrs() {
        document.querySelectorAll("[data-edit]").forEach(function (el) {
            el.removeAttribute("data-edit");
            el.removeAttribute("data-edit-kind");
            el.removeAttribute("data-edit-multiline");
            el.removeAttribute("data-edit-max");
            el.removeAttribute("data-edit-base");
        });
        document.querySelectorAll(".page-eletrajz .e-col-list").forEach(function (el) {
            el.removeAttribute("role");
            el.removeAttribute("tabindex");
            el.removeAttribute("aria-label");
        });
    }

    function editableCount() {
        return document.querySelectorAll("main.page [data-edit]").length;
    }

    // ── A modell alkalmazása a látható lapra (a main.js rendereivel) ─────
    function applyModelToPage(content) {
        if (!content) return;
        api.applySection("altalanos", content.altalanos);
        api.applySection("projektek", content.projektek);
        api.applySection("elerhetoseg", content.elerhetoseg);
        api.applySection("felvetelek", content.felvetelek);
        api.applySection("eletrajz", content.eletrajz);
    }

    // ═══ Főoldal hero kép (Card 2) ═══════════════════════════════════════
    // A home-on (`.hero-frame img` asztal / `.m-page-photo img` mobil) a
    // szerkesztő módban a képre kattintva fájlválasztó nyílik; a kiválasztott
    // képet a kliens canvas-szal ≤1600px-es JPEG-re (q≈0.82) kicsinyíti és
    // POST /api/admin/upload-ra küldi. A válasz `path`-ja a draft
    // altalanos.hero.src-jébe kerül. A fókuszt a képen húzva (drag) lehet
    // állítani, a nagyítás EGY zoom csúszkával (hero.zoom 1–3), az alt szöveg
    // a panel mezőjével (altalanos.hero.alt.hu|en) szerkeszthető.
    function heroImages() {
        return document.querySelectorAll(".hero-frame img, .m-page-photo img");
    }
    function isHomePage() {
        return heroImages().length > 0;
    }
    function heroModel() {
        if (!state.model) return null;
        if (!isObj(state.model.altalanos)) state.model.altalanos = {};
        if (!isObj(state.model.altalanos.hero)) state.model.altalanos.hero = clone(HERO_DEFAULT);
        var h = state.model.altalanos.hero;
        if (!isObj(h.alt)) h.alt = clone(HERO_DEFAULT.alt);
        h.zoom = normPhotoZoom(h.zoom);
        return h;
    }
    function parseFocus(focus) {
        var s = typeof focus === "string" ? focus.trim() : "";
        if (!HERO_FOCUS_RE.test(s)) return { x: 50, y: 0 };
        var parts = s.split(" ");
        return {
            x: Math.min(100, parseInt(parts[0], 10) || 0),
            y: Math.min(100, parseInt(parts[1], 10) || 0)
        };
    }
    function setHeroMessage(text, isError) {
        if (!heroRefs.msg) return;
        heroRefs.msg.textContent = text || "";
        heroRefs.msg.classList.toggle("is-error", !!isError && !!text);
        heroRefs.msg.classList.toggle("is-ok", !isError && !!text);
    }

    function shrinkHeroImage(file) {
        return new Promise(function (resolve, reject) {
            var url = null;
            var cleanup = function () {
                if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } url = null; }
            };
            var draw = function (source, sw, sh) {
                var scale = Math.min(1, HERO_MAX_SIDE / Math.max(sw || 1, sh || 1));
                var w = Math.max(1, Math.round((sw || 1) * scale));
                var h = Math.max(1, Math.round((sh || 1) * scale));
                var canvas = document.createElement("canvas");
                canvas.width = w;
                canvas.height = h;
                var ctx = canvas.getContext("2d");
                if (!ctx) { cleanup(); reject(new Error("canvas")); return; }
                // Átlátszó PNG → a lap krém háttere, ne fekete.
                ctx.fillStyle = "#f4eddf";
                ctx.fillRect(0, 0, w, h);
                ctx.imageSmoothingEnabled = true;
                if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
                ctx.drawImage(source, 0, 0, w, h);
                if (typeof source.close === "function") { try { source.close(); } catch (e) { /* ignore */ } }
                try {
                    canvas.toBlob(function (blob) {
                        cleanup();
                        if (!blob) reject(new Error("encode"));
                        else resolve(blob);
                    }, "image/jpeg", HERO_JPEG_Q);
                } catch (err) {
                    cleanup();
                    reject(err);
                }
            };
            function loadWithImage() {
                var img = new Image();
                url = URL.createObjectURL(file);
                img.onload = function () { draw(img, img.naturalWidth || img.width, img.naturalHeight || img.height); };
                img.onerror = function () { cleanup(); reject(new Error("load")); };
                img.src = url;
            }
            if (typeof window.createImageBitmap === "function") {
                window.createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bmp) {
                    draw(bmp, bmp.width, bmp.height);
                }).catch(function () { loadWithImage(); });
            } else {
                loadWithImage();
            }
        });
    }

    function blobToBase64(blob) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function () {
                var s = String(reader.result || "");
                var i = s.indexOf(",");
                resolve(i >= 0 ? s.slice(i + 1) : s);
            };
            reader.onerror = function () { reject(new Error("read")); };
            reader.readAsDataURL(blob);
        });
    }

    function uploadHeroFile(file) {
        if (heroUploading) return;
        setHeroMessage("", false);
        if (!file || (typeof file.type === "string" && file.type && file.type.indexOf("image/") !== 0)) {
            setHeroMessage(tr("Csak kép tölthető fel.", "Only an image can be uploaded."), true);
            return;
        }
        heroUploading = true;
        if (heroPanel) heroPanel.classList.add("is-busy");
        if (heroRefs.change) heroRefs.change.disabled = true;
        setHeroMessage(tr("Feltöltés…", "Uploading…"), false);

        shrinkHeroImage(file).then(function (blob) {
            if (!blob) throw new Error("encode");
            if (blob.size > HERO_MAX_BYTES) {
                var err = new Error("too_large");
                err.code = "too_large";
                throw err;
            }
            return blobToBase64(blob).then(function (b64) {
                return fetch("/api/admin/upload", {
                    method: "POST",
                    credentials: "same-origin",
                    cache: "no-store",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ data: b64, mime: "image/jpeg" })
                }).catch(function () {
                    var netErr = new Error("network");
                    netErr.code = "network";
                    throw netErr;
                });
            });
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                return { res: res, data: isObj(data) ? data : {} };
            });
        }).then(function (r) {
            if (r.res.status === 401) {
                var authErr = new Error("auth");
                authErr.code = "auth";
                throw authErr;
            }
            if (!r.res.ok || r.data.ok !== true || typeof r.data.path !== "string") {
                var srvErr = new Error("server");
                srvErr.code = "server";
                srvErr.serverMessage = r.data && typeof r.data.message === "string" ? r.data.message : "";
                throw srvErr;
            }
            var hero = heroModel();
            if (!hero) return;
            hero.src = r.data.path;
            api.applySection("altalanos", state.model.altalanos);
            onModelChanged();
            refreshHeroPanel();
            setHeroMessage(tr("Kép feltöltve.", "Image uploaded."), false);
        }).catch(function (err) {
            var msg;
            if (err && err.code === "too_large") msg = tr("A kép túl nagy.", "The image is too large.");
            else if (err && err.code === "auth") msg = tr("Jelentkezz be újra.", "Please sign in again.");
            else if (err && err.code === "network") msg = tr("Nem érkezett válasz a szervertől.", "No response from the server.");
            else if (err && err.code === "server") {
                msg = err.serverMessage || tr("A feltöltés nem sikerült.", "Upload failed.");
            } else msg = tr("Csak kép tölthető fel.", "Only an image can be uploaded.");
            setHeroMessage(msg, true);
        }).then(function () {
            heroUploading = false;
            if (heroPanel) heroPanel.classList.remove("is-busy");
            if (heroRefs.change) heroRefs.change.disabled = false;
        });
    }

    function openHeroFilePicker() {
        if (!state.editing || !heroPanel || !heroFileInput) return;
        if (state.active) commitActive();
        try { heroFileInput.click(); } catch (err) { /* ignore */ }
    }

    function onHeroZoomInput() {
        var hero = heroModel();
        if (!hero || !heroRefs.zoom) return;
        var z = normPhotoZoom(parseFloat(heroRefs.zoom.input.value));
        hero.zoom = z;
        heroRefs.zoom.out.textContent = formatZoom(z);
        api.applySection("altalanos", state.model.altalanos);
        onModelChanged();
    }

    function onHeroAltInput() {
        var hero = heroModel();
        if (!hero || !heroRefs.alt) return;
        if (!isObj(hero.alt)) hero.alt = clone(HERO_DEFAULT.alt);
        hero.alt[lang()] = heroRefs.alt.value;
        api.applySection("altalanos", state.model.altalanos);
        onModelChanged();
    }

    function refreshHeroPanel() {
        if (!heroPanel) return;
        var hero = heroModel();
        if (!hero) return;
        var L = lang();
        if (heroRefs.zoom) {
            var z = normPhotoZoom(hero.zoom);
            if (heroRefs.zoom.input.value !== String(z)) heroRefs.zoom.input.value = String(z);
            heroRefs.zoom.out.textContent = formatZoom(z);
        }
        if (heroRefs.alt) {
            var alt = isObj(hero.alt) ? hero.alt : {};
            var v = typeof alt[L] === "string" ? alt[L] : "";
            if (heroRefs.alt.value !== v) heroRefs.alt.value = v;
            heroRefs.alt.setAttribute("data-edit", "altalanos.hero.alt." + L);
            heroRefs.alt.maxLength = 200;
        }
        if (heroRefs.altLabel) {
            heroRefs.altLabel.textContent = tr("Képszöveg", "Image description") + " (" + L.toUpperCase() + ")";
        }
        heroPanel.setAttribute("aria-label", tr("Fő kép szerkesztése", "Home image editor"));
        ["change", "zoomLabel"].forEach(function (key) {
            var el = heroRefs[key];
            if (!el) return;
            var hu = el.dataset.huText;
            var en = el.dataset.enText;
            if (hu !== undefined) el.textContent = L === "en" ? en : hu;
        });
    }

    function makeHeroSlider(id, huText, enText, min, max, step) {
        var wrap = document.createElement("label");
        wrap.className = "hero-edit-slider";
        wrap.setAttribute("for", id);
        var text = document.createElement("span");
        text.className = "hero-edit-label";
        text.dataset.huText = huText;
        text.dataset.enText = enText;
        text.textContent = tr(huText, enText);
        var input = document.createElement("input");
        input.type = "range";
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.id = id;
        input.className = "hero-edit-range";
        var out = document.createElement("output");
        out.className = "hero-edit-out";
        out.setAttribute("for", id);
        wrap.appendChild(text);
        wrap.appendChild(input);
        wrap.appendChild(out);
        return { wrap: wrap, text: text, input: input, out: out };
    }

    function removeHeroPanel() {
        if (heroDrag) cancelHeroDrag();
        if (heroPanel && heroPanel.parentNode) heroPanel.parentNode.removeChild(heroPanel);
        heroPanel = null;
        heroFileInput = null;
        heroRefs = {};
        heroImages().forEach(function (img) {
            img.draggable = true;
            try { img.style.removeProperty("-webkit-user-drag"); } catch (err) { /* ignore */ }
        });
    }

    function ensureHeroPanel() {
        if (!state.editing || !state.model || !isHomePage()) {
            removeHeroPanel();
            return null;
        }
        if (heroPanel) {
            refreshHeroPanel();
            return heroPanel;
        }
        heroPanel = document.createElement("div");
        heroPanel.className = "hero-edit-panel";
        heroPanel.setAttribute("role", "region");
        heroPanel.setAttribute("aria-label", "Fő kép szerkesztése");

        var top = document.createElement("div");
        top.className = "hero-edit-row";

        var change = document.createElement("button");
        change.type = "button";
        change.className = "edit-bar-btn hero-edit-change";
        change.dataset.huText = "Kép cserélése";
        change.dataset.enText = "Change image";
        change.textContent = tr("Kép cserélése", "Change image");
        change.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            openHeroFilePicker();
        });

        var msg = document.createElement("span");
        msg.className = "hero-edit-msg";
        msg.setAttribute("aria-live", "polite");

        top.appendChild(change);
        top.appendChild(msg);

        var zoom = makeHeroSlider("hero-edit-zoom", "Nagyítás", "Zoom", 1, 3, 0.05);
        zoom.input.addEventListener("input", onHeroZoomInput);

        var altWrap = document.createElement("label");
        altWrap.className = "hero-edit-alt";
        altWrap.setAttribute("for", "hero-edit-alt");
        var altLabel = document.createElement("span");
        altLabel.className = "hero-edit-label";
        altLabel.textContent = tr("Képszöveg", "Image description");
        var altInput = document.createElement("input");
        altInput.type = "text";
        altInput.id = "hero-edit-alt";
        altInput.className = "hero-edit-text";
        altInput.maxLength = 200;
        altInput.autocomplete = "off";
        altInput.spellcheck = false;
        altInput.addEventListener("input", onHeroAltInput);
        altInput.addEventListener("keydown", function (event) {
            if (event.key === "Escape" || event.key === "Esc") {
                event.preventDefault();
                altInput.blur();
            }
        });
        altWrap.appendChild(altLabel);
        altWrap.appendChild(altInput);

        heroFileInput = document.createElement("input");
        heroFileInput.type = "file";
        heroFileInput.accept = "image/*";
        heroFileInput.className = "hero-edit-file";
        heroFileInput.tabIndex = -1;
        heroFileInput.setAttribute("aria-hidden", "true");
        heroFileInput.addEventListener("change", function () {
            var file = heroFileInput.files && heroFileInput.files[0] ? heroFileInput.files[0] : null;
            try { heroFileInput.value = ""; } catch (err) { /* ignore */ }
            if (file) uploadHeroFile(file);
        });

        heroPanel.appendChild(top);
        heroPanel.appendChild(zoom.wrap);
        heroPanel.appendChild(altWrap);
        heroPanel.appendChild(heroFileInput);
        header.appendChild(heroPanel);

        // A hero képek (asztal + mobil) húzhatóak: ne indítsák a natív kép-drag-et.
        heroImages().forEach(function (img) {
            img.draggable = false;
            img.style.webkitUserDrag = "none";
        });

        heroRefs = {
            change: change,
            msg: msg,
            zoom: { input: zoom.input, out: zoom.out },
            zoomLabel: zoom.text,
            alt: altInput,
            altLabel: altLabel
        };
        refreshHeroPanel();
        return heroPanel;
    }

    // ── Hero kép drag: a húzás a hero.focus-t állítja (dx → X, dy → Y) ──
    // A pointerdown/pointermove/pointerup a documenten (capture) fut; a
    // kattintás (<5 px mozdítás) fájlválasztó marad, húzás után nem nyílik.
    function heroFrameOf(img) {
        return img && img.parentElement ? img.parentElement : img;
    }
    function heroImgFromEvent(event) {
        if (!state.editing) return null;
        var t = event.target;
        return t && t.closest ? t.closest(".hero-frame img, .m-page-photo img") : null;
    }
    function onHeroPointerDown(event) {
        var img = heroImgFromEvent(event);
        if (!img) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        var hero = heroModel();
        if (!hero) return;
        var frame = heroFrameOf(img);
        var rect = frame.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var f = parseFocus(hero.focus);
        heroDrag = {
            img: img,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            x: f.x,
            y: f.y,
            w: rect.width,
            h: rect.height,
            moved: false
        };
        heroDragClickSuppress = null;
        try { img.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    }
    function onHeroPointerMove(event) {
        var d = heroDrag;
        if (!d || event.pointerId !== d.pointerId) return;
        if (!d.moved) {
            var tx = event.clientX - d.startX;
            var ty = event.clientY - d.startY;
            if (Math.sqrt(tx * tx + ty * ty) < HERO_DRAG_THRESHOLD) return;
            d.moved = true;
            document.documentElement.classList.add("hero-dragging");
        }
        var dx = event.clientX - d.lastX;
        var dy = event.clientY - d.lastY;
        d.lastX = event.clientX;
        d.lastY = event.clientY;
        d.x = Math.max(0, Math.min(100, d.x - (dx / d.w) * 100));
        d.y = Math.max(0, Math.min(100, d.y - (dy / d.h) * 100));
        var hero = heroModel();
        if (!hero) return;
        hero.focus = Math.round(d.x) + "% " + Math.round(d.y) + "%";
        api.applySection("altalanos", state.model.altalanos);
        onModelChanged();
        event.preventDefault();
    }
    function endHeroDrag(event) {
        var d = heroDrag;
        if (!d) return;
        if (event && event.pointerId !== undefined && event.pointerId !== d.pointerId) return;
        heroDrag = null;
        document.documentElement.classList.remove("hero-dragging");
        try {
            if (d.img && d.img.hasPointerCapture && d.img.hasPointerCapture(d.pointerId)) {
                d.img.releasePointerCapture(d.pointerId);
            }
        } catch (err) { /* ignore */ }
        if (d.moved) {
            heroDragClickSuppress = {
                x: event && typeof event.clientX === "number" ? event.clientX : null,
                y: event && typeof event.clientY === "number" ? event.clientY : null,
                t: Date.now()
            };
        }
    }
    function cancelHeroDrag() {
        var d = heroDrag;
        heroDrag = null;
        heroDragClickSuppress = null;
        document.documentElement.classList.remove("hero-dragging");
        if (!d) return;
        try {
            if (d.img && d.img.hasPointerCapture && d.img.hasPointerCapture(d.pointerId)) {
                d.img.releasePointerCapture(d.pointerId);
            }
        } catch (err) { /* ignore */ }
    }
    // A húzás utáni (ugyanott, ugyanakkor keletkező) kattintás nem nyit
    // fájlválasztót; minden más kattintás igen.
    function consumeHeroDragClick(event) {
        if (heroDrag) return true;
        var s = heroDragClickSuppress;
        if (!s) return false;
        heroDragClickSuppress = null;
        if (Date.now() - s.t > 1500) return false;
        if (s.x === null || s.y === null || !event) return true;
        var cx = typeof event.clientX === "number" ? event.clientX : 0;
        var cy = typeof event.clientY === "number" ? event.clientY : 0;
        return Math.abs(cx - s.x) <= 2 && Math.abs(cy - s.y) <= 2;
    }

    // ── /projektek/ fotó drag: a HELYSZÍNI képen (desktop .p-photo img,
    // mobil .m-proj-photo img). A húzás a projektek[i].photoFocus-t állítja
    // (dx → X, dy → Y, 0–100), és az aktív fotó alján megjelenik a .p-zoom
    // csík (Nagyítás range → photoZoom). Az admin előnézet NEM húzható.
    function isProjektekPage() {
        return !!document.querySelector("main.page-projektek .p-list, main.page-projektek .m-proj-grid");
    }
    function projectIndexOfBox(box) {
        var item = box && box.closest ? box.closest(".p-item, .m-proj-item") : null;
        if (!item || !item.parentElement) return -1;
        return Array.prototype.indexOf.call(item.parentElement.children, item);
    }
    function projectPhotoFromTarget(target) {
        if (!state.editing || !state.model || !isProjektekPage()) return null;
        if (!target || !target.closest) return null;
        if (target.closest(".p-zoom")) return null;
        var img = target.closest(".page-projektek .p-photo img, .page-projektek .m-proj-photo img");
        if (!img) return null;
        var box = img.closest(".p-photo, .m-proj-photo");
        if (!box) return null;
        var index = projectIndexOfBox(box);
        if (index < 0) return null;
        var item = Array.isArray(state.model.projektek) ? state.model.projektek[index] : null;
        if (!item) return null;
        return {
            img: img,
            box: box,
            index: index,
            item: item,
            mobile: box.classList.contains("m-proj-photo")
        };
    }
    function removeProjectZoomBar() {
        if (projectZoomUi && projectZoomUi.bar && projectZoomUi.bar.parentNode) {
            projectZoomUi.bar.parentNode.removeChild(projectZoomUi.bar);
        }
        projectZoomUi = null;
    }
    function refreshProjectZoomBar() {
        var ui = projectZoomUi;
        if (!ui) return;
        if (!ui.box.isConnected) { removeProjectZoomBar(); return; }
        var item = state.model && Array.isArray(state.model.projektek) ? state.model.projektek[ui.index] : null;
        if (!item) { removeProjectZoomBar(); return; }
        var z = normPhotoZoom(item.photoZoom);
        if (ui.input.value !== String(z)) ui.input.value = String(z);
        ui.out.textContent = formatZoom(z);
        var L = lang();
        var labelText = L === "en" ? "Zoom" : "Nagyítás";
        if (ui.label.textContent !== labelText) ui.label.textContent = labelText;
        ui.input.setAttribute("aria-label", labelText);
        ui.bar.setAttribute("aria-label", L === "en" ? "Zoom project photo" : "Projektfotó nagyítása");
    }
    function setActiveProjectPhoto(index, mobile) {
        // A látható példány (desktop .p-photo / mobil .m-proj-photo) kapja a
        // csíkot; a másik nézet (rejtett) nem.
        var box = null;
        var sel = mobile ? ".m-proj-grid .m-proj-item .m-proj-photo" : ".p-list .p-item .p-photo";
        var boxes = document.querySelectorAll(sel);
        for (var i = 0; i < boxes.length; i++) {
            var b = boxes[i];
            if (projectIndexOfBox(b) !== index) continue;
            if (!b.querySelector("img")) continue;
            if (visibleInLayout(b)) { box = b; break; }
            if (!box) box = b;
        }
        if (!box) { removeProjectZoomBar(); return; }
        if (projectZoomUi && projectZoomUi.box === box &&
            projectZoomUi.bar && projectZoomUi.bar.parentNode === box) {
            projectZoomUi.index = index;
            projectZoomUi.mobile = mobile;
            refreshProjectZoomBar();
            return;
        }
        removeProjectZoomBar();
        var bar = document.createElement("div");
        bar.className = "p-zoom";
        var label = document.createElement("span");
        label.className = "p-zoom-label";
        var input = document.createElement("input");
        input.type = "range";
        input.className = "p-zoom-range";
        input.min = "1";
        input.max = "3";
        input.step = "0.05";
        var out = document.createElement("output");
        out.className = "p-zoom-out";
        bar.appendChild(label);
        bar.appendChild(input);
        bar.appendChild(out);
        // A csíkon belüli kattintás/húzás ne nyissa/csukja a mobil akkordiont
        // és ne indítsa a fotó fókusz-húzását.
        ["pointerdown", "pointermove", "pointerup", "pointercancel", "click", "dblclick"].forEach(function (t) {
            bar.addEventListener(t, function (event) { event.stopPropagation(); });
        });
        input.addEventListener("input", function () {
            var ui = projectZoomUi;
            if (!ui || !state.model) return;
            var item = state.model.projektek[ui.index];
            if (!item) return;
            var z = normPhotoZoom(parseFloat(input.value));
            item.photoZoom = z;
            out.textContent = formatZoom(z);
            api.applySection("projektek", state.model.projektek);
            refreshProjectZoomBar();
            onModelChanged();
        });
        box.appendChild(bar);
        projectZoomUi = { box: box, index: index, mobile: mobile, bar: bar, label: label, input: input, out: out };
        refreshProjectZoomBar();
    }
    function onProjectPointerDown(event) {
        var hit = projectPhotoFromTarget(event.target);
        if (!hit) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        // A pointerdown az aktív fotót is beállítja (a csík odakerül).
        setActiveProjectPhoto(hit.index, hit.mobile);
        var rect = hit.box.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        hit.img.draggable = false;
        try { hit.img.style.webkitUserDrag = "none"; } catch (err) { /* ignore */ }
        var f = parseFocus(hit.item.photoFocus);
        projectDrag = {
            img: hit.img,
            box: hit.box,
            index: hit.index,
            mobile: hit.mobile,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            x: f.x,
            y: f.y,
            w: rect.width,
            h: rect.height,
            moved: false
        };
        projectDragClickSuppress = null;
        try { hit.img.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    }
    function onProjectPointerMove(event) {
        var d = projectDrag;
        if (!d || event.pointerId !== d.pointerId) return;
        if (!d.moved) {
            var tx = event.clientX - d.startX;
            var ty = event.clientY - d.startY;
            if (Math.sqrt(tx * tx + ty * ty) < PROJECT_DRAG_THRESHOLD) return;
            d.moved = true;
            document.documentElement.classList.add("proj-dragging");
        }
        var dx = event.clientX - d.lastX;
        var dy = event.clientY - d.lastY;
        d.lastX = event.clientX;
        d.lastY = event.clientY;
        d.x = Math.max(0, Math.min(100, d.x - (dx / d.w) * 100));
        d.y = Math.max(0, Math.min(100, d.y - (dy / d.h) * 100));
        var item = state.model && Array.isArray(state.model.projektek) ? state.model.projektek[d.index] : null;
        if (!item) return;
        item.photoFocus = Math.round(d.x) + "% " + Math.round(d.y) + "%";
        api.applySection("projektek", state.model.projektek);
        refreshProjectZoomBar();
        onModelChanged();
        event.preventDefault();
    }
    function endProjectDrag(event) {
        var d = projectDrag;
        if (!d) return;
        if (event && event.pointerId !== undefined && event.pointerId !== d.pointerId) return;
        projectDrag = null;
        document.documentElement.classList.remove("proj-dragging");
        try {
            if (d.img && d.img.hasPointerCapture && d.img.hasPointerCapture(d.pointerId)) {
                d.img.releasePointerCapture(d.pointerId);
            }
        } catch (err) { /* ignore */ }
        if (d.moved) {
            projectDragClickSuppress = {
                x: event && typeof event.clientX === "number" ? event.clientX : null,
                y: event && typeof event.clientY === "number" ? event.clientY : null,
                t: Date.now()
            };
        }
    }
    function cancelProjectDrag() {
        var d = projectDrag;
        projectDrag = null;
        projectDragClickSuppress = null;
        document.documentElement.classList.remove("proj-dragging");
        if (!d) return;
        try {
            if (d.img && d.img.hasPointerCapture && d.img.hasPointerCapture(d.pointerId)) {
                d.img.releasePointerCapture(d.pointerId);
            }
        } catch (err) { /* ignore */ }
    }
    // A húzás utáni (ugyanott, ugyanakkor keletkező) kattintás ne
    // aktiválódjon (mobil akkordion ne nyíljon/csukódjon, asztali link ne
    // navigáljon). Minden más kattintás megy tovább.
    function consumeProjectDragClick(event) {
        if (projectDrag) return true;
        var s = projectDragClickSuppress;
        if (!s) return false;
        projectDragClickSuppress = null;
        if (Date.now() - s.t > 1500) return false;
        if (s.x === null || s.y === null || !event) return true;
        var cx = typeof event.clientX === "number" ? event.clientX : 0;
        var cy = typeof event.clientY === "number" ? event.clientY : 0;
        return Math.abs(cx - s.x) <= 2 && Math.abs(cy - s.y) <= 2;
    }


    // ── Szerkesztés gomb (a lap felső felében, fixed) ────────────────────
    // Nem szerkesztés módban „Szerkesztés” / „Edit”, szerkesztés módban
    // „Mentés és kilépés” / „Save & exit” (a klikk commitálja a nyitott
    // mezőt és kilép).
    function fabLabel() {
        var editing = !!state.editing;
        return editing
            ? { hu: "Mentés és kilépés", en: "Save & exit" }
            : { hu: "Szerkesztés", en: "Edit" };
    }
    // A Közzététel gomb (asztali klaszter és mobil felső sáv) közös állapota:
    // felirat „Közzététel” / „Közzététel…” publishing alatt, disabled ha
    // nincs mentetlen változás vagy épp publikál.
    function renderPublishBtn(btn) {
        if (!btn) return;
        var busy = state.publishing || publishStoredBusy;
        setLabel(btn,
            busy ? "Közzététel…" : "Közzététel",
            busy ? "Publishing…" : "Publish");
        // Szerkesztés módban piszkozat nélkül tiltott; nézet módban a
        // piszkozat (ha van) a felső gombbal tehető közzé — a gomb accent
        // marad, csak publikálás közben tiltódik.
        btn.disabled = busy || (state.editing && !state.dirty);
        btn.setAttribute("aria-busy", busy ? "true" : "false");
    }
    function startPublish(event) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        if (state.publishing) return;
        if (!state.editing) {
            publishStored();
            return;
        }
        if (!state.dirty || !state.model) return;
        publish();
    }
    // Nézet módban (bejelentkezve) a mentett piszkozat tehető közzé a felső
    // Közzététel gombbal: a szerver tartalom + a localStorage piszkozat
    // összevetése után a publish() ugyanazt a POST-ot küldi, mint edit módban.
    function publishStored() {
        if (state.publishing || publishStoredBusy || state.editing || !state.authed) return;
        var stored = readStoredDraft();
        if (!stored) return;
        publishStoredBusy = true;
        state.message = "";
        renderFab();
        fetch("/api/admin/content", { credentials: "same-origin", cache: "no-store" })
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function (data) {
                publishStoredBusy = false;
                if (state.editing || !state.authed) {
                    renderFab();
                    return;
                }
                var server = normalizeModel(clone(data));
                var model = normalizeModel(clone(stored));
                state.server = server;
                state.serverJson = JSON.stringify(server);
                state.model = model;
                state.dirty = JSON.stringify(model) !== state.serverJson;
                if (!state.dirty) {
                    removeStoredDraft();
                    state.status = "saved";
                    renderFab();
                    return;
                }
                publish();
            })
            .catch(function () {
                publishStoredBusy = false;
                state.message = tr("Nem érkezett válasz a szervertől.", "No response from the server.");
                renderFab();
            });
    }
    function renderFab() {
        if (fab) {
            var lbl = fabLabel();
            fab.dataset.hu = lbl.hu;
            fab.dataset.en = lbl.en;
            fab.setAttribute("data-en", lbl.en);
            fab.textContent = lang() === "en" ? lbl.en : lbl.hu;
            fab.setAttribute("aria-pressed", state.editing ? "true" : "false");
        }
        renderPublishBtn(publishFab);
    }
    // Asztali kétgombos klaszter: balra Szerkesztés / Mentés és kilépés
    // (ink), jobbra 8px-re Közzététel (accent). Egyetlen fixed konténer.
    function makeFab() {
        if (editCluster) return editCluster;
        editCluster = document.createElement("div");
        editCluster.className = "edit-cluster";
        fab = document.createElement("button");
        fab.type = "button";
        fab.className = "edit-fab";
        fab.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            if (state.editing) {
                // Mentés és kilépés: a nyitva lévő mező beírt értéke a
                // piszkozatba kerül, aztán jön a publikus nézet.
                if (state.active) commitActive();
                exitEdit();
            } else enterEdit();
        });
        publishFab = document.createElement("button");
        publishFab.type = "button";
        publishFab.className = "publish-fab";
        publishFab.addEventListener("click", startPublish);
        editCluster.appendChild(fab);
        editCluster.appendChild(publishFab);
        header.appendChild(editCluster);
        renderFab();
        return editCluster;
    }
    function removeFab() {
        if (editCluster && editCluster.parentNode) editCluster.parentNode.removeChild(editCluster);
        editCluster = null;
        fab = null;
        publishFab = null;
    }

    // ── Mobil felső szerkesztő sáv (.m-edit-top) ─────────────────────────
    // ≤960px-en a fixed .edit-fab rejtve (CSS): helyette a <main.page> első
    // gyermekeként egy in-flow, sticky sáv ül (48px, --bg, alsó hairline) —
    // bal az „← Mentés és kilépés” gomb (ugyanaz a művelet: aktív mező
    // commitja + exitEdit), jobb az oldal neve. Csak szerkesztés módban
    // létezik; >960px-en a CSS rejti, ott a fab a régi helyén marad.
    // A sáv a normál flow-ban van, így nem takar tartalmat.
    var editTop = null;
    var editTopRefs = {};
    var EDIT_TOP_PAGES = [
        ["home", "Főoldal", "Home"],
        ["page-koncert", "Koncertek", "Concerts"],
        ["page-projektek", "Projektek", "Projects"],
        ["page-felvetelek", "Felvételek", "Recordings"],
        ["page-eletrajz", "Életrajz", "Biography"],
        ["page-elerhetoseg", "Elérhetőség", "Contact"]
    ];
    function editTopPageName() {
        var main = document.querySelector("main.page");
        for (var i = 0; main && i < EDIT_TOP_PAGES.length; i++) {
            if (main.classList.contains(EDIT_TOP_PAGES[i][0])) {
                return { hu: EDIT_TOP_PAGES[i][1], en: EDIT_TOP_PAGES[i][2] };
            }
        }
        return { hu: "Oldal", en: "Page" };
    }
    function renderEditTop() {
        if (!editTop) return;
        var en = lang() === "en";
        var exitHu = "← Mentés és kilépés";
        var exitEn = "← Save & exit";
        setLabel(editTopRefs.exit, exitHu, exitEn);
        editTopRefs.exit.setAttribute("data-hu-aria-label", "Mentés és kilépés");
        editTopRefs.exit.setAttribute("data-en-aria-label", "Save & exit");
        editTopRefs.exit.setAttribute("aria-label", en ? "Save & exit" : "Mentés és kilépés");
        var pn = editTopPageName();
        setLabel(editTopRefs.page, pn.hu, pn.en);
        renderPublishBtn(editTopRefs.publish);
    }
    function removeEditTop() {
        if (editTop && editTop.parentNode) editTop.parentNode.removeChild(editTop);
        editTop = null;
        editTopRefs = {};
    }
    function ensureEditTop() {
        if (!state.editing) return;
        var mainEl = document.querySelector("main.page");
        if (!mainEl) { removeEditTop(); return; }
        if (editTop && editTop.parentNode === mainEl && editTop.isConnected) {
            renderEditTop();
            return;
        }
        removeEditTop();
        editTop = document.createElement("div");
        editTop.className = "m-edit-top";
        var exitBtn = document.createElement("button");
        exitBtn.type = "button";
        exitBtn.className = "m-edit-exit";
        exitBtn.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            if (state.active) commitActive();
            exitEdit();
        });
        var nameEl = document.createElement("span");
        nameEl.className = "m-edit-page";
        var pubBtn = document.createElement("button");
        pubBtn.type = "button";
        pubBtn.className = "m-edit-publish";
        pubBtn.addEventListener("click", startPublish);
        editTop.appendChild(exitBtn);
        editTop.appendChild(nameEl);
        editTop.appendChild(pubBtn);
        editTopRefs = { exit: exitBtn, page: nameEl, publish: pubBtn };
        mainEl.insertBefore(editTop, mainEl.firstChild);
        renderEditTop();
    }

    // ── Munkasáv (fixed alul, csak szerkesztő módban) ────────────────────
    function setLabel(el, hu, en) {
        el.dataset.hu = hu;
        el.dataset.en = en;
        el.setAttribute("data-en", en);
        el.textContent = lang() === "en" ? en : hu;
    }

    function ensureBar() {
        if (bar) return bar;
        bar = document.createElement("div");
        bar.className = "edit-bar";
        bar.setAttribute("role", "region");
        bar.setAttribute("aria-label", "Szerkesztő sáv");

        var info = document.createElement("div");
        info.className = "edit-bar-info";
        var status = document.createElement("span");
        status.className = "edit-bar-status";
        status.setAttribute("aria-live", "polite");
        var msg = document.createElement("span");
        msg.className = "edit-bar-msg";
        msg.setAttribute("aria-live", "polite");
        info.appendChild(status);
        info.appendChild(msg);

        var preview = document.createElement("a");
        preview.className = "edit-bar-btn edit-bar-preview";
        preview.target = "_blank";
        preview.rel = "noopener";

        var exitBtn = document.createElement("button");
        exitBtn.type = "button";
        exitBtn.className = "edit-bar-btn edit-bar-exit";
        exitBtn.addEventListener("click", function (event) {
            event.preventDefault();
            exitEdit();
        });

        bar.appendChild(info);
        bar.appendChild(preview);
        bar.appendChild(exitBtn);
        header.appendChild(bar);
        barRefs = { status: status, msg: msg, preview: preview, exit: exitBtn };
        return bar;
    }
    function removeBar() {
        if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
        bar = null;
        barRefs = {};
    }

    function renderBar() {
        if (!bar || !state.editing) return;
        var hasFields = editableCount() > 0 || !!concEditor || !!recEditor;
        var hu, en;
        if (state.status === "published") { hu = "Közzétéve!"; en = "Published!"; }
        else if (state.dirty || state.status === "draft") { hu = "Piszkozat"; en = "Draft"; }
        else { hu = "Minden mentve"; en = "All saved"; }
        setLabel(barRefs.status, hu, en);
        barRefs.status.classList.toggle("is-dirty", state.dirty || state.status === "draft");
        barRefs.status.classList.toggle("is-published", state.status === "published");

        var message = state.message;
        if (!message && !hasFields) message = tr("Ezen a lapon nincs szerkeszthető mező", "No editable fields on this page");
        barRefs.msg.textContent = message;
        barRefs.msg.hidden = !message;
        barRefs.msg.classList.toggle("is-error", !!state.message);

        setLabel(barRefs.preview, "Előnézet", "Preview");
        setLabel(barRefs.exit, "Kilépés", "Exit");
        // A Közzététel már nem a sávban van: a felső klaszter és a mobil
        // felső sáv tükrözi a publishing/dirty állapotot.
        renderFab();
        if (editTop) renderEditTop();

        var url;
        try {
            url = new URL(window.location.href);
            url.searchParams.set("draft", "1");
            barRefs.preview.href = url.pathname + url.search;
        } catch (err) {
            barRefs.preview.href = window.location.pathname + "?draft=1";
        }
        // A hero-szerkesztő panel a munkasáv fölé ül (pontos alsó térköz).
        try {
            root.style.setProperty("--edit-bar-h", bar.offsetHeight + "px");
        } catch (err) { /* ignore */ }
    }

    // ── Szerkesztő mód be/ki ─────────────────────────────────────────────
    function enterEdit() {
        if (state.editing || !state.authed) return Promise.resolve();
        var token = ++state.loadToken;
        return fetch("/api/admin/content", { credentials: "same-origin", cache: "no-store" })
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function (data) {
                if (token !== state.loadToken || !state.authed) return;
                var server = normalizeModel(clone(data));
                var model = clone(server);
                var stored = readStoredDraft();
                if (stored) model = normalizeModel(clone(stored));
                state.server = server;
                state.serverJson = JSON.stringify(server);
                state.model = model;
                state.dirty = JSON.stringify(state.model) !== state.serverJson;
                state.status = state.dirty ? "draft" : "saved";
                state.message = "";
                state.editing = true;
                // /koncertek/: a nyitott koncert-panel (fix overlay) záródik,
                // helyette a szerkesztő nézet jön; a naptár DOM-ja rejtve marad.
                if (api.closeOpenCalPanel) api.closeOpenCalPanel();
                root.classList.add("is-editing");
                if (api.unlockContactLinks) api.unlockContactLinks();
                renderFab();
                ensureBar();
                ensureEditTop();
                applyModelToPage(state.model);
                bindAll();
                ensureHeroPanel();
                syncConcertsEditor();
                syncRecordingsEditor();
                renderBar();
            })
            .catch(function (err) {
                if (token !== state.loadToken) return;
                // A szerkesztő nem indult el (hálózat / lejárt munkamenet):
                // ne nyissunk félkész módot, csak jelezzük a konzolon.
                state.editing = false;
                root.classList.remove("is-editing");
                renderFab();
                removeBar();
                removeEditTop();
                try { console.warn("inline editor:", err); } catch (e) { /* ignore */ }
            });
    }

    function exitEdit() {
        // A nyitott mező beírt (még nem Enterrel zárult) szövege ne vesszen
        // el: a piszkozatba mentjük, mielőtt a kilépő nézet renderelődik.
        if (state.active) commitActive();
        var model = state.model;
        var modelConcerts = model && isObj(model.koncertek) ? model.koncertek : null;
        state.editing = false;
        state.loadToken++;
        unmountConcertsEditor();
        unmountRecordingsEditor();
        closeListEditor(false, false);
        cancelHeroDrag();
        cancelProjectDrag();
        removeProjectZoomBar();
        root.classList.remove("is-editing");
        if (api.relockContactLinks) api.relockContactLinks();
        renderFab();
        removeBar();
        removeEditTop();
        removeHeroPanel();
        try { root.style.removeProperty("--edit-bar-h"); } catch (err) { /* ignore */ }
        state.message = "";
        // Kilépés után a bejelentkezett nézet a PISZKOZATOT mutatja (mint a
        // /koncertek/ naptára) — a draft modellel renderelünk a publikált
        // szerver helyett: a hero és a projektfotók fókusza/nagyítása nem
        // ugrik vissza a közzétett értékre, amíg nincs Közzététel.
        var leave = model || state.server;
        if (leave) {
            applyModelToPage(leave);
            bindAll();
        }
        // /koncertek/: a naptár a szerkesztett modellel tér vissza (a kal adat
        // frissül a state.model.koncertek-ből: címek, törölt/hozzáadott koncert).
        if (modelConcerts && isKoncertsPage()) {
            if (api.applyConcerts) api.applyConcerts(modelConcerts);
            else api.applySection("koncertek", modelConcerts);
        }
        state.model = null;
        state.dirty = false;
        state.status = "saved";
        renderFab();
    }

    // ── Helyben szerkesztés: az érték a mezőbe, a mező a helyére ─────────
    function openField(source, event) {
        if (!state.editing || !state.model) return;
        if (state.active) {
            if (state.active.source === source) return;
            commitActive();
        }
        if (api.finishMorph) api.finishMorph();

        var kind = source.getAttribute("data-edit-kind") || "text";
        var multiline = source.getAttribute("data-edit-multiline") === "1";
        var path = source.getAttribute("data-edit");
        if (!path) return;
        var target = source;
        if (kind === "url" && source.tagName === "A") {
            target = source.querySelector(".c-val") || source;
        }

        var raw = getPath(state.model, path);
        var value;
        if (kind === "members") {
            value = Array.isArray(raw) ? raw.join(", ") : (typeof raw === "string" ? raw : "");
            multiline = false;
        } else {
            value = typeof raw === "string" ? raw : (raw === undefined || raw === null ? "" : String(raw));
        }

        // Hiányzó fordítás: ha a szerkesztett EN mező üres, a placeholder a
        // magyar (fallback) szöveget mutatja — a mező ÉRTÉKE üres marad, így
        // a puszta megnyitás/bezárás nem írja be a magyart az _en mezőbe és
        // nem teszi „dirty"-vé a piszkozatot. (projektek: *_en → magyar pár;
        // altalanos/felvetelek/eletrajz: *.en → *.hu.)
        var placeholder = "";
        if (value === "") {
            var fbPath = "";
            if (/_en$/.test(path)) fbPath = path.slice(0, -3);
            else if (/\.en$/.test(path)) fbPath = path.slice(0, -2) + "hu";
            if (fbPath) {
                var fbRaw = getPath(state.model, fbPath);
                if (kind === "members") {
                    placeholder = Array.isArray(fbRaw)
                        ? fbRaw.join(", ")
                        : (typeof fbRaw === "string" ? fbRaw : "");
                } else {
                    placeholder = typeof fbRaw === "string" ? fbRaw : "";
                }
            }
        }
        // Közösségi link mezők (név / URL) placeholder-e, ha üres.
        if (!placeholder) {
            var socM = /^elerhetoseg\.socials\.\d+\.(name|url)$/.exec(path);
            if (socM) placeholder = socM[1] === "name" ? tr("Név", "Name") : "https://…";
        }

        // A szöveg dobozának mérése a csere ELŐTT: a mező pontosan ezt a
        // helyet tölti ki, így a layout nem ugrik.
        var rect = target.getBoundingClientRect();
        var cs = window.getComputedStyle(target);
        var padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
        var padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
        var bL = parseFloat(cs.borderLeftWidth) || 0, bR = parseFloat(cs.borderRightWidth) || 0;
        var bT = parseFloat(cs.borderTopWidth) || 0, bB = parseFloat(cs.borderBottomWidth) || 0;
        var contentW = Math.max(0, rect.width - padL - padR - bL - bR);
        var contentH = Math.max(0, rect.height - padT - padB - bT - bB);
        if (kind === "url") contentW = Math.max(contentW, 160);
        if (source.classList && source.classList.contains("c-soc-name")) contentW = Math.max(contentW, 120);
        var writing = cs.writingMode || "horizontal-tb";
        var inlineHost = cs.display === "inline";
        // Gombon belül nem lehet input (érvénytelen DOM, nem fókuszálható):
        // ott fix pozíciójú overlay mezőt teszünk a szöveg doboza fölé.
        var overlay = !!(source.closest && source.closest("button"));

        var field = document.createElement(multiline ? "textarea" : "input");
        if (!multiline) field.type = "text";
        field.className = "inline-edit-field";
        field.value = value;
        if (placeholder) field.setAttribute("placeholder", placeholder);
        try { field.spellcheck = false; } catch (e) { /* ignore */ }
        var max = parseInt(source.getAttribute("data-edit-max"), 10);
        if (max > 0) field.maxLength = max;
        field.style.width = contentW + "px";
        field.style.height = contentH + "px";
        if (writing !== "horizontal-tb") {
            field.style.writingMode = writing;
            if (cs.textOrientation) field.style.textOrientation = cs.textOrientation;
        }
        if (inlineHost) field.style.display = "inline-block";

        var oldNodes = [];
        if (overlay) {
            var left = rect.left + bL + padL;
            var top = rect.top + bT + padT;
            field.style.position = "fixed";
            field.style.left = left + "px";
            field.style.top = top + "px";
            field.style.zIndex = "6";
            target.style.visibility = "hidden";
            document.body.appendChild(field);
        } else {
            while (target.firstChild) oldNodes.push(target.removeChild(target.firstChild));
            target.appendChild(field);
            target.classList.add("is-field-open");
        }

        var af = {
            source: source,
            target: target,
            field: field,
            oldNodes: oldNodes,
            path: path,
            kind: kind,
            multiline: multiline,
            overlay: overlay,
            closed: false
        };
        state.active = af;

        field.addEventListener("click", function (e) { e.stopPropagation(); });
        field.addEventListener("keydown", function (e) {
            if (e.isComposing) return;
            var key = e.key;
            if (key === "Enter") {
                e.preventDefault();
                commitActive();
            } else if (key === "Escape" || key === "Esc") {
                e.preventDefault();
                cancelActive();
            }
        });
        field.addEventListener("blur", function () {
            if (state.active === af && !af.closed) commitActive();
        });

        try { field.focus(); } catch (e) { /* ignore */ }
        var len = field.value.length;
        try { field.setSelectionRange(len, len); } catch (e) { /* ignore */ }
    }

    function restoreTarget(af) {
        var field = af.field;
        if (field && field.parentNode) field.parentNode.removeChild(field);
        if (af.overlay) {
            if (af.target) af.target.style.visibility = "";
        } else if (af.target) {
            af.target.classList.remove("is-field-open");
            try {
                while (af.target.firstChild) af.target.removeChild(af.target.firstChild);
                for (var i = 0; i < af.oldNodes.length; i++) af.target.appendChild(af.oldNodes[i]);
            } catch (err) { /* ignore */ }
        }
    }

    function closeField(af) {
        if (!af || af.closed) return;
        af.closed = true;
        if (state.active === af) state.active = null;
        restoreTarget(af);
    }

    function commitActive() {
        var af = state.active;
        if (!af || af.closed) return;
        var value = af.field ? af.field.value : "";
        closeField(af);
        applyFieldValue(af, value);
    }

    function cancelActive() {
        var af = state.active;
        if (!af) return;
        closeField(af);
    }

    function onModelChanged() {
        var json = JSON.stringify(state.model);
        var dirty = json !== state.serverJson;
        state.dirty = dirty;
        state.message = "";
        if (dirty) {
            writeStoredDraft(state.model);
            state.status = "draft";
        } else {
            removeStoredDraft();
            state.status = "saved";
        }
        renderBar();
    }

    function updateFelvetelekDom(path) {
        var m = /^felvetelek\.items\.(\d+)\.title\.(hu|en)$/.exec(path);
        if (!m) {
            api.applySection("felvetelek", state.model.felvetelek);
            return;
        }
        var mi = Number(m[1]);
        var items = state.model.felvetelek && state.model.felvetelek.items;
        if (!Array.isArray(items)) return;
        var item = items[mi];
        if (!item) return;
        var filtered = validFelvetelIndices(items);
        var domIndex = filtered.indexOf(mi);
        if (domIndex < 0) return;
        var hu = item.title && typeof item.title.hu === "string" ? item.title.hu : "";
        var en = item.title && typeof item.title.en === "string" ? item.title.en : "";
        var enOk = en.trim() !== "";
        var shown = lang() === "en" && enOk ? en : hu;
        [".page-felvetelek .r-page .rec-title", ".page-felvetelek .m-page .m-rec-title"].forEach(function (sel) {
            var h = document.querySelectorAll(sel)[domIndex];
            if (!h) return;
            h.dataset.hu = hu;
            h.dataset.en = enOk ? en : hu;
            h.setAttribute("data-en", enOk ? en : hu);
            h.textContent = shown;
            var wrap = h.closest(".rec-item, .m-rec-item");
            if (wrap) {
                var frame = wrap.querySelector("iframe");
                if (frame) {
                    frame.dataset.huTitle = hu;
                    frame.dataset.enTitle = enOk ? en : hu;
                    frame.setAttribute("title", shown);
                }
            }
        });
    }

    function applyFieldValue(af, rawValue) {
        if (!state.model) return;
        var path = af.path;
        var value = String(rawValue == null ? "" : rawValue);
        if (af.kind === "url") {
            value = normalizeUrlInput(value);
        }
        if (af.kind === "members") {
            var arr = value.split(/[,\u00b7\n]/).map(function (s) { return s.trim(); })
                .filter(function (s) { return s.length > 0; });
            setPath(state.model, path, arr);
        } else {
            setPath(state.model, path, value);
        }

        if (path.indexOf("altalanos.") === 0) {
            api.applySection("altalanos", state.model.altalanos);
        } else if (path.indexOf("projektek.") === 0) {
            // Az applySection("projektek") → applyProjects már meghívja a
            // layoutProjectBands()-t; itt nem hívjuk még egyszer.
            api.applySection("projektek", state.model.projektek);
        } else if (path.indexOf("felvetelek.items.") === 0) {
            updateFelvetelekDom(path);
        } else if (path.indexOf("eletrajz.") === 0) {
            api.applySection("eletrajz", state.model.eletrajz);
            if (api.layoutEletrajzBands) api.layoutEletrajzBands();
        } else if (path.indexOf("elerhetoseg.") === 0) {
            api.applySection("elerhetoseg", state.model.elerhetoseg);
        }
        // Előbb visszakötjük a mezőket (az újraépített DOM data-edit
        // attribútumai), aztán frissítjük a sávot: különben a renderBar a
        // még jelöletlen DOM-ot látja és „nincs szerkeszthető mező”-t írna.
        bindAll();
        onModelChanged();
    }

    // ── Közzététel ───────────────────────────────────────────────────────
    function publish() {
        if (state.publishing || !state.model) return;
        if (state.active) commitActive();
        state.publishing = true;
        state.message = "";
        renderBar();
        fetch("/api/admin/publish", {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: state.model })
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                return { res: res, data: isObj(data) ? data : {} };
            });
        }).then(function (r) {
            state.publishing = false;
            var res = r.res, data = r.data;
            if (res.ok && data.ok === true) {
                state.server = clone(state.model);
                state.serverJson = JSON.stringify(state.server);
                state.dirty = false;
                state.status = "published";
                state.message = data.live === false && data.notice ? data.notice : "";
                removeStoredDraft();
                if (!state.editing) state.model = null;
                renderBar();
                renderFab();
                return;
            }
            state.message = (data && data.message) ? data.message
                : tr("A közzététel nem sikerült.", "Publish failed.");
            if (state.dirty) state.status = "draft";
            if (!state.editing) state.model = null;
            renderBar();
            renderFab();
        }).catch(function () {
            state.publishing = false;
            state.message = tr("Nem érkezett válasz a szervertől.", "No response from the server.");
            if (!state.editing) state.model = null;
            renderBar();
            renderFab();
        });
    }

    // ── URL mező normalizálás: scheme nélküli, domain-szerű érték → https:// ─
    function normalizeUrlInput(v) {
        var s = typeof v === "string" ? v.trim() : "";
        if (!s) return "";
        if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
        if (s.indexOf("//") === 0) return "https:" + s;
        if (!/\s/.test(s)) {
            var host = s.split(/[\/?#]/)[0];
            if (/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(host)) return "https://" + s;
        }
        return s;
    }

    // ── /elerhetoseg/ közösségi linkek: + hozzáadás; kukák törlése ───────
    // A + jel (2 socialnál a tulipán régi helyén, 3-nál a tulipán 3-linkes
    // helyén) egy új elemet tesz a draft socials listájába ({name:"", url:""}),
    // majd megnyitja a név mezőt. A kuka gombok (.c-trash, data-del-entry) a
    // bejegyzést teljesen törlik:
    // email → email="", phone → phone="", social:<i> → splice.
    function contactSocialsArr() {
        if (!state.model) return null;
        if (!isObj(state.model.elerhetoseg)) state.model.elerhetoseg = {};
        var c = state.model.elerhetoseg;
        if (!Array.isArray(c.socials)) c.socials = [];
        return c.socials;
    }

    function visibleInLayout(node) {
        return !!(node && node.getClientRects && node.getClientRects().length);
    }

    function addContactSocial() {
        if (!state.editing || !state.model) return;
        if (state.active) commitActive();
        var list = contactSocialsArr();
        if (!list || list.length >= 4) return;
        list.push({ name: "", url: "" });
        api.applySection("elerhetoseg", state.model.elerhetoseg);
        bindAll();
        onModelChanged();
        // Az új social név mezőjének megnyitása (a látható nézetben).
        var idx = list.length - 1;
        var names = document.querySelectorAll('.page-elerhetoseg .c-soc[data-social-index="' + idx + '"] .c-soc-name');
        var target = null;
        for (var i = 0; i < names.length; i++) {
            if (visibleInLayout(names[i])) { target = names[i]; break; }
        }
        if (!target && names.length) target = names[0];
        if (target) openField(target);
    }

    // A bejegyzés teljes törlése a kukára kattintva (email / phone / social:i).
    // A maradék elemeket a main.js applyContact() rendezi slotokba.
    var CONTACT_ENTRY_ORDER = ["email", "phone", "social:0", "social:1", "social:2", "social:3"];
    function deleteContactEntry(key) {
        if (!state.editing || !state.model) return;
        if (state.active) commitActive();
        if (!isObj(state.model.elerhetoseg)) state.model.elerhetoseg = {};
        var c = state.model.elerhetoseg;
        var ord = CONTACT_ENTRY_ORDER.indexOf(key);
        if (key === "email") {
            c.email = "";
        } else if (key === "phone") {
            c.phone = "";
        } else if (/^social:\d+$/.test(key || "")) {
            var idx = parseInt(key.slice(7), 10);
            if (Array.isArray(c.socials) && idx >= 0 && idx < c.socials.length) c.socials.splice(idx, 1);
        } else {
            return;
        }
        api.applySection("elerhetoseg", c);
        bindAll();
        onModelChanged();
        // Fókusz: a legközelebbi látható kukára (ugyanaz a pozíció a maradék
        // listában), különben a + jelre. A zárt .c-reveal inert, az ott lévő
        // kuka nem fókuszálható: az ilyet kihagyjuk, és a látható + jelre
        // (vagy a maradék slab gombjára) tesszük a fókuszt.
        var trashes = document.querySelectorAll(".page-elerhetoseg .c-trash");
        var vis = [];
        for (var i = 0; i < trashes.length; i++) {
            if (!visibleInLayout(trashes[i])) continue;
            if (trashes[i].closest && trashes[i].closest("[inert]")) continue;
            vis.push(trashes[i]);
        }
        var target = null;
        if (vis.length) {
            var want = ord < 0 ? 0 : Math.min(ord, vis.length - 1);
            target = vis[want];
        }
        if (!target) {
            var adds = document.querySelectorAll(".page-elerhetoseg .c-social-add");
            for (var j = 0; j < adds.length; j++) {
                if (visibleInLayout(adds[j])) { target = adds[j]; break; }
            }
        }
        if (!target) {
            var slabs = document.querySelectorAll(".page-elerhetoseg .c-slab");
            for (var k = 0; k < slabs.length; k++) {
                if (visibleInLayout(slabs[k])) { target = slabs[k]; break; }
            }
        }
        if (target) {
            try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
        }
    }

    // ── /eletrajz/: per-item lista-szerkesztő panel (szerkesztés mód) ────
    // A lista elemei nem inline data-edit mezők (a több soros szöveg
    // egysoros inputban levágódna): a lista-oszlopra kattintva ez a dialog
    // nyílik. Soronként [jelölő][HU textarea][EN textarea][↑][↓][×], a
    // HU|EN páron nincs másoló gomb.
    // Minden módosítás a state.model.eletrajz.sections[i].list-be ír, a
    // nyilvános lista élőben újrarenderel (applyEletrajzLive), a piszkozat
    // az onModelChanged-en át mentődik. Esc / „Kész" zár, fókusz a listára.
    var eListEditor = null;

    function mkel(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined && text !== null) n.textContent = text;
        return n;
    }

    function autoGrowArea(area) {
        if (!area || !area.isConnected) return;
        var border = area.offsetHeight - area.clientHeight;
        area.style.height = "auto";
        var h = area.scrollHeight + (border > 0 ? border : 0);
        area.style.height = Math.max(34, h) + "px";
    }

    // HU|EN textarea-pár: azonos magasság = a kettő közül a nagyobbik
    // természetes magassága (bármelyik nő → mindkettő nő).
    function equalizeAreaPair(a, b) {
        if (!a || !b || !a.isConnected || !b.isConnected) return;
        var ba = a.offsetHeight - a.clientHeight;
        var bb = b.offsetHeight - b.clientHeight;
        a.style.height = "auto";
        b.style.height = "auto";
        var h = Math.max(34,
            a.scrollHeight + (ba > 0 ? ba : 0),
            b.scrollHeight + (bb > 0 ? bb : 0));
        a.style.height = h + "px";
        b.style.height = h + "px";
    }
    function equalizeListBiPairs(root) {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll(".e-le-bi").forEach(function (bi) {
            var areas = bi.querySelectorAll(".e-le-area");
            if (areas.length === 2) equalizeAreaPair(areas[0], areas[1]);
        });
    }

    function eletrajzSectionsModel() {
        if (!state.model) return null;
        if (!isObj(state.model.eletrajz)) state.model.eletrajz = { sections: [] };
        if (!Array.isArray(state.model.eletrajz.sections)) state.model.eletrajz.sections = [];
        return state.model.eletrajz.sections;
    }

    function ensureSectionList(sec) {
        if (!isObj(sec.list)) sec.list = {};
        if (!isObj(sec.list.title)) sec.list.title = { hu: "", en: "" };
        if (typeof sec.list.title.hu !== "string") sec.list.title.hu = "";
        if (typeof sec.list.title.en !== "string") sec.list.title.en = "";
        if (!Array.isArray(sec.list.items)) sec.list.items = [];
        return sec.list;
    }

    function applyEletrajzLive() {
        if (!state.model || !state.editing) return;
        api.applySection("eletrajz", state.model.eletrajz);
        if (api.layoutEletrajzBands) api.layoutEletrajzBands();
        bindAll();
        onModelChanged();
    }

    function findVisibleEletrajzListCol(idx) {
        var groups = [".page-eletrajz .e-list .e-item", ".page-eletrajz .e-m-list .e-m-item"];
        for (var g = 0; g < groups.length; g++) {
            var item = document.querySelectorAll(groups[g])[idx];
            if (!item) continue;
            var col = item.querySelector(".e-col-list");
            if (col && visibleInLayout(col)) return col;
        }
        return null;
    }

    function closeListEditor(refocus, apply) {
        if (!eListEditor) return;
        var ed = eListEditor;
        eListEditor = null;
        try { document.removeEventListener("keydown", ed.onDocKey, true); } catch (err) { /* ignore */ }
        if (ed.backdrop && ed.backdrop.parentNode) ed.backdrop.parentNode.removeChild(ed.backdrop);
        if (apply !== false && state.editing && state.model) applyEletrajzLive();
        if (refocus && state.editing) {
            var col = findVisibleEletrajzListCol(ed.sectionIndex);
            if (col) {
                if (!col.hasAttribute("tabindex")) col.setAttribute("tabindex", "-1");
                try { col.focus({ preventScroll: true }); } catch (err) { try { col.focus(); } catch (e) { /* ignore */ } }
            }
        }
    }

    // Kétnyelvű pár a panelen: HU | EN (nincs másoló gomb).
    // Visszatér {node, hu, en}.
    function makeListBi(o) {
        var wrap = mkel("div", "e-le-bi");
        var huCell = mkel("div", "e-le-cell");
        var enCell = mkel("div", "e-le-cell");

        var huCap = mkel("div", "e-le-caprow");
        huCap.appendChild(mkel("span", "e-le-cap", "HU"));
        var enCap = mkel("div", "e-le-caprow");
        enCap.appendChild(mkel("span", "e-le-cap", "EN"));

        function makeInput(labelText, placeholder) {
            var node = o.multiline ? mkel("textarea", "e-le-input e-le-area") : mkel("input", "e-le-input");
            if (!o.multiline) node.type = "text";
            else node.rows = 1;
            node.maxLength = o.max || 300;
            node.spellcheck = false;
            node.setAttribute("aria-label", labelText);
            if (placeholder) node.setAttribute("placeholder", placeholder);
            return node;
        }
        var hu = makeInput(o.huLabel || "HU", o.placeholder || "");
        var en = makeInput(o.enLabel || "EN", "");
        hu.value = typeof o.huValue === "string" ? o.huValue : "";
        en.value = typeof o.enValue === "string" ? o.enValue : "";

        function fire() {
            if (o.multiline) {
                autoGrowArea(hu);
                autoGrowArea(en);
                equalizeAreaPair(hu, en);
            }
            if (o.onInput) o.onInput(hu.value, en.value);
        }
        hu.addEventListener("input", fire);
        en.addEventListener("input", fire);

        huCell.appendChild(huCap);
        huCell.appendChild(hu);
        enCell.appendChild(enCap);
        enCell.appendChild(en);
        wrap.appendChild(huCell);
        wrap.appendChild(enCell);
        return { node: wrap, hu: hu, en: en };
    }

    function openListEditor(sectionIndex, opener) {
        if (!state.editing || !state.model) return;
        if (state.active) commitActive();
        if (eListEditor) closeListEditor(false, false);
        var sections = eletrajzSectionsModel();
        var sec = sections && sections[sectionIndex];
        if (!sec) return;
        var list = ensureSectionList(sec);

        var backdrop = mkel("div", "e-le-backdrop");
        var panel = mkel("div", "e-le-panel");
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");
        panel.setAttribute("tabindex", "-1");
        panel.setAttribute("aria-labelledby", "e-le-heading");

        function pairShown(p) {
            var hu = isObj(p) && typeof p.hu === "string" ? p.hu : "";
            var en = isObj(p) && typeof p.en === "string" ? p.en : "";
            return (lang() === "en" && en.trim() !== "" ? en : hu).trim();
        }
        var shownTitle = pairShown(list.title) || pairShown(sec.title)
            || tr("Életrajz szekció", "Biography section");

        var head = mkel("div", "e-le-head");
        var h2 = mkel("h2", "e-le-title", tr(shownTitle + " szerkesztése", "Edit " + shownTitle));
        h2.id = "e-le-heading";
        var closeBtn = mkel("button", "e-le-close", "×");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", tr("Bezárás", "Close"));
        closeBtn.addEventListener("click", function () { closeListEditor(true); });
        head.appendChild(h2);
        head.appendChild(closeBtn);

        var body = mkel("div", "e-le-body");

        var titleBlock = mkel("div", "e-le-titleblock");
        titleBlock.appendChild(mkel("div", "e-le-caption", tr("Lista címe", "List title")));
        var titlePair = makeListBi({
            huValue: list.title.hu,
            enValue: list.title.en,
            multiline: false,
            max: 120,
            huLabel: tr("Lista címe (HU)", "List title (HU)"),
            enLabel: tr("Lista címe (EN)", "List title (EN)"),
            onInput: function (hu, en) {
                list.title.hu = hu;
                list.title.en = en;
                applyEletrajzLive();
            }
        });
        titleBlock.appendChild(titlePair.node);
        body.appendChild(titleBlock);

        var rowsHost = mkel("div", "e-le-rows");
        body.appendChild(rowsHost);

        var foot = mkel("div", "e-le-foot");
        var addBtn = mkel("button", "e-le-btn e-le-add", tr("+ Elem", "+ Item"));
        addBtn.type = "button";
        addBtn.addEventListener("click", addItem);
        var doneBtn = mkel("button", "e-le-btn e-le-done", tr("Kész", "Done"));
        doneBtn.type = "button";
        doneBtn.addEventListener("click", function () { closeListEditor(true); });
        foot.appendChild(addBtn);
        foot.appendChild(doneBtn);

        panel.appendChild(head);
        panel.appendChild(body);
        panel.appendChild(foot);
        backdrop.appendChild(panel);

        function focusRowField(rowIndex, selector) {
            var row = rowsHost.querySelector('.e-le-row[data-row="' + rowIndex + '"]');
            if (!row) return;
            var node = row.querySelector(selector || ".e-le-area");
            if (node) try { node.focus(); } catch (err) { /* ignore */ }
        }

        function focusRowTool(rowIndex, act) {
            var row = rowsHost.querySelector('.e-le-row[data-row="' + rowIndex + '"]');
            if (!row) return;
            var btn = act ? row.querySelector('[data-act="' + act + '"]') : null;
            if (!btn || btn.disabled) {
                btn = row.querySelector('[data-act="up"]:not([disabled]), [data-act="down"]:not([disabled])');
            }
            if (!btn) btn = row.querySelector(".e-le-del");
            if (btn) try { btn.focus(); } catch (err) { /* ignore */ }
        }

        function moveItem(j, dir) {
            var k = j + dir;
            if (k < 0 || k >= list.items.length) return;
            var tmp = list.items[j];
            list.items[j] = list.items[k];
            list.items[k] = tmp;
            applyEletrajzLive();
            renderRows();
            focusRowTool(k, dir < 0 ? "up" : "down");
        }

        function deleteItem(j, it) {
            var k = list.items.indexOf(it);
            if (k === -1) k = j;
            if (k < 0 || k >= list.items.length) return;
            list.items.splice(k, 1);
            applyEletrajzLive();
            renderRows();
            if (list.items.length) {
                focusRowField(Math.min(k, list.items.length - 1), ".e-le-area");
            } else {
                try { addBtn.focus(); } catch (err) { /* ignore */ }
            }
        }

        function buildRow(it, j) {
            if (!isObj(it)) { it = { label: "", hu: "", en: "" }; list.items[j] = it; }
            if (typeof it.label !== "string") it.label = "";
            if (typeof it.hu !== "string") it.hu = "";
            if (typeof it.en !== "string") it.en = "";

            var row = mkel("div", "e-le-row");
            row.setAttribute("data-row", String(j));

            var labCell = mkel("div", "e-le-cell e-le-cell--label");
            var labCap = mkel("div", "e-le-caprow");
            labCap.appendChild(mkel("span", "e-le-cap", tr("Jelölő", "Tag")));
            var labInput = mkel("input", "e-le-input");
            labInput.type = "text";
            labInput.maxLength = 40;
            labInput.spellcheck = false;
            labInput.value = it.label;
            labInput.setAttribute("placeholder", tr("pl. 2019", "e.g. 2019"));
            labInput.setAttribute("aria-label", tr("Elem jelölője", "Item tag") + " " + (j + 1));
            labInput.addEventListener("input", function () {
                it.label = labInput.value;
                applyEletrajzLive();
            });
            labCell.appendChild(labCap);
            labCell.appendChild(labInput);

            var pair = makeListBi({
                huValue: it.hu,
                enValue: it.en,
                multiline: true,
                max: 300,
                huLabel: tr("Elem szövege (HU)", "Item text (HU)") + " " + (j + 1),
                enLabel: tr("Elem szövege (EN)", "Item text (EN)") + " " + (j + 1),
                onInput: function (hu, en) {
                    it.hu = hu;
                    it.en = en;
                    applyEletrajzLive();
                }
            });

            var tools = mkel("div", "e-le-tools");
            var up = mkel("button", "e-le-tool", "↑");
            up.type = "button";
            up.setAttribute("data-act", "up");
            up.setAttribute("aria-label", tr("Felhúzás", "Move up"));
            up.disabled = j === 0;
            up.addEventListener("click", function () { moveItem(j, -1); });
            var down = mkel("button", "e-le-tool", "↓");
            down.type = "button";
            down.setAttribute("data-act", "down");
            down.setAttribute("aria-label", tr("Lenyomás", "Move down"));
            down.disabled = j === list.items.length - 1;
            down.addEventListener("click", function () { moveItem(j, 1); });
            var del = mkel("button", "e-le-tool e-le-del", "×");
            del.type = "button";
            del.setAttribute("data-act", "del");
            del.setAttribute("aria-label", tr("Elem törlése", "Delete item"));
            del.addEventListener("click", function () {
                var bar = mkel("div", "e-le-confirm");
                bar.appendChild(mkel("span", "", tr("Biztosan törlöd?", "Delete this item?")));
                var yes = mkel("button", "e-le-link e-le-danger", tr("Törlés", "Delete"));
                yes.type = "button";
                var no = mkel("button", "e-le-link", tr("Mégse", "Cancel"));
                no.type = "button";
                function removeBar() { if (bar.parentNode) bar.parentNode.removeChild(bar); }
                yes.addEventListener("click", function () {
                    removeBar();
                    deleteItem(j, it);
                });
                no.addEventListener("click", function () {
                    removeBar();
                    try { del.focus(); } catch (err) { /* ignore */ }
                });
                bar.appendChild(yes);
                bar.appendChild(no);
                row.appendChild(bar);
                try { no.focus(); } catch (err) { /* ignore */ }
            });
            tools.appendChild(up);
            tools.appendChild(down);
            tools.appendChild(del);

            row.appendChild(labCell);
            row.appendChild(pair.node);
            row.appendChild(tools);
            return row;
        }

        function renderRows() {
            rowsHost.replaceChildren();
            if (!list.items.length) {
                rowsHost.appendChild(mkel("p", "e-le-empty",
                    tr("Még nincs elem. A „+ Elem” gombbal adhatsz hozzá.",
                        "No items yet. Add one with “+ Item”.")));
                return;
            }
            list.items.forEach(function (it, j) {
                rowsHost.appendChild(buildRow(it, j));
            });
            rowsHost.querySelectorAll(".e-le-area").forEach(autoGrowArea);
            equalizeListBiPairs(rowsHost);
        }

        function addItem() {
            list.items.push({ label: "", hu: "", en: "" });
            applyEletrajzLive();
            renderRows();
            focusRowField(list.items.length - 1, ".e-le-area");
        }

        backdrop.addEventListener("click", function (event) {
            if (event.target === backdrop) closeListEditor(true);
        });

        panel.addEventListener("keydown", function (event) {
            if (event.key !== "Tab") return;
            var f = Array.prototype.filter.call(
                panel.querySelectorAll("button:not([disabled]), input:not([disabled]), textarea:not([disabled])"),
                function (n) { return visibleInLayout(n); }
            );
            if (!f.length) return;
            var first = f[0];
            var last = f[f.length - 1];
            var active = document.activeElement;
            if (event.shiftKey && (active === first || active === panel)) {
                event.preventDefault();
                try { last.focus(); } catch (err) { /* ignore */ }
            } else if (!event.shiftKey && active === last) {
                event.preventDefault();
                try { first.focus(); } catch (err) { /* ignore */ }
            }
        });

        var onDocKey = function (event) {
            if (event.key === "Escape" || event.key === "Esc") {
                event.preventDefault();
                event.stopPropagation();
                closeListEditor(true);
            }
        };
        document.addEventListener("keydown", onDocKey, true);

        eListEditor = {
            backdrop: backdrop,
            panel: panel,
            sectionIndex: sectionIndex,
            list: list,
            opener: opener || null,
            onDocKey: onDocKey
        };

        document.body.appendChild(backdrop);
        renderRows();
        try { panel.focus(); } catch (err) { /* ignore */ }
    }

    // ── Hero kép drag (pointer events, capture): dx/dy → hero.focus ──────
    document.addEventListener("pointerdown", onHeroPointerDown, true);
    document.addEventListener("pointermove", onHeroPointerMove, true);
    document.addEventListener("pointerup", endHeroDrag, true);
    document.addEventListener("pointercancel", endHeroDrag, true);

    // ── /projektek/ fotó drag (pointer events, capture) ──────────────────
    document.addEventListener("pointerdown", onProjectPointerDown, true);
    document.addEventListener("pointermove", onProjectPointerMove, true);
    document.addEventListener("pointerup", endProjectDrag, true);
    document.addEventListener("pointercancel", endProjectDrag, true);
    // A natív kép-drag (szellemkép) ne induljon el a húzás alatt.
    document.addEventListener("dragstart", function (event) {
        if (!state.editing) return;
        var t = event.target;
        if (t && t.closest && t.closest(".page-projektek .p-photo img, .page-projektek .m-proj-photo img")) {
            event.preventDefault();
        }
    }, true);

    // ── Események: kattintás a szerkeszthető mezőre (capture) ────────────
    document.addEventListener("click", function (event) {
        if (!state.editing) return;
        if (state.active && state.active.field &&
            (event.target === state.active.field || state.active.field.contains(event.target))) {
            return; // a mezőn belüli kattintás (kurzor, kijelölés) marad
        }
        // /projektek/: a zoom csík kattintása ne nyissa/csukja az akkordiont
        // (a range natív működése marad: nincs preventDefault).
        if (event.target && event.target.closest && event.target.closest(".p-zoom")) {
            event.stopPropagation();
            return;
        }
        // /projektek/ fotó: húzás után a kattintás ne aktiválódjon (mobil
        // akkordion ne nyíljon/csukódjon, asztali link ne navigáljon).
        var projPhoto = event.target && event.target.closest
            ? event.target.closest(".page-projektek .p-photo img, .page-projektek .m-proj-photo img")
            : null;
        if (projPhoto) {
            if (consumeProjectDragClick(event)) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        // /eletrajz/: a lista-oszlop (szerkesztés módban) a per-item
        // lista-szerkesztő panelt nyitja — a lista elemei nem data-edit-ek.
        var eletrajzList = event.target && event.target.closest
            ? event.target.closest(".page-eletrajz .e-col-list")
            : null;
        if (eletrajzList) {
            event.preventDefault();
            event.stopPropagation();
            var eItem = eletrajzList.closest(".e-item, .e-m-item");
            if (!eItem) return;
            var siblings = eItem.parentNode ? eItem.parentNode.children : null;
            var eIdx = siblings ? Array.prototype.indexOf.call(siblings, eItem) : -1;
            if (eIdx >= 0) openListEditor(eIdx, eletrajzList);
            return;
        }
        // /elerhetoseg/: a + jel új social linket ad a draft listához, a × a
        // 3.-at eltávolítja (mindkettő csak szerkesztés módban látszik).
        var addBtn = event.target && event.target.closest
            ? event.target.closest(".page-elerhetoseg .c-social-add")
            : null;
        if (addBtn) {
            event.preventDefault();
            event.stopPropagation();
            addContactSocial();
            return;
        }
        var rmBtn = event.target && event.target.closest
            ? event.target.closest(".page-elerhetoseg .c-trash")
            : null;
        if (rmBtn) {
            event.preventDefault();
            event.stopPropagation();
            deleteContactEntry(rmBtn.getAttribute("data-del-entry"));
            return;
        }
        // A hero képre kattintva (asztali .hero-frame img / mobil .m-page-photo
        // img) fájlválasztó nyílik — de csak kattintásra (<5 px mozdítás);
        // húzás (fókusz állítása) után NEM.
        var heroImg = event.target && event.target.closest
            ? event.target.closest(".hero-frame img, .m-page-photo img")
            : null;
        if (heroImg) {
            event.preventDefault();
            event.stopPropagation();
            if (consumeHeroDragClick(event)) return;
            openHeroFilePicker();
            return;
        }
        var editable = event.target && event.target.closest
            ? event.target.closest("main.page [data-edit]")
            : null;
        if (!editable) return;
        event.preventDefault();
        event.stopPropagation();
        openField(editable, event);
    }, true);

    // /eletrajz/: billentyűzetről a lista-oszlop (role=button) Enter/Space-re
    // nyitja a per-item lista-szerkesztőt (a .e-col-list-en belül csak
    // nem-interaktív tartalom van).
    document.addEventListener("keydown", function (event) {
        if (!state.editing || eListEditor) return;
        if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
        var col = event.target && event.target.closest
            ? event.target.closest(".page-eletrajz .e-col-list")
            : null;
        if (!col) return;
        if (event.target.closest("input, textarea, select, button, a")) return;
        event.preventDefault();
        event.stopPropagation();
        var item = col.closest(".e-item, .e-m-item");
        if (!item) return;
        var sibs = item.parentNode ? item.parentNode.children : null;
        var idx = sibs ? Array.prototype.indexOf.call(sibs, item) : -1;
        if (idx >= 0) openListEditor(idx, col);
    }, true);

    // ── Admin-session állapot + hydration események ──────────────────────
    function onAdminChange(ok) {
        state.authed = ok === true;
        if (state.authed) {
            window.RebiAdminDeleteConcert = deleteConcertFromPanel;
            if (!fab) makeFab();
            bindAll();
        } else {
            try { delete window.RebiAdminDeleteConcert; } catch (err) { window.RebiAdminDeleteConcert = undefined; }
            state.loadToken++;
            var lostModel = state.model;
            var lostConcerts = lostModel && isObj(lostModel.koncertek) ? lostModel.koncertek : null;
            if (state.editing) {
                if (state.active) commitActive();
                state.editing = false;
                unmountConcertsEditor();
                unmountRecordingsEditor();
                closeListEditor(false, false);
                cancelHeroDrag();
                cancelProjectDrag();
                removeProjectZoomBar();
                root.classList.remove("is-editing");
                if (api.relockContactLinks) api.relockContactLinks();
                removeBar();
                removeEditTop();
                // Lejárt munkamenet: a kilépő nézet a szerkesztett (draft)
                // modellel marad — hero fókusz+nagyítás, projektfotók, szövegek
                // (mint a /koncertek/ naptára), nem a publikált szerverrel.
                if (lostModel) applyModelToPage(lostModel);
                // /koncertek/: a naptár a szerkesztett modellel tér vissza,
                // nem a hidegen hagyott régivel.
                if (lostConcerts && isKoncertsPage() && api.applyConcerts) {
                    api.applyConcerts(lostConcerts);
                }
            }
            removeHeroPanel();
            try { root.style.removeProperty("--edit-bar-h"); } catch (err) { /* ignore */ }
            removeEditTop();
            removeFab();
            closeListEditor(false, false);
            clearEditAttrs();
            state.model = null;
            state.server = null;
            state.dirty = false;
            state.status = "saved";
        }
    }

    window.addEventListener("site:hydrated", function () {
        if (!state.authed) return;
        // Új lap/DOM: a régi aktív fotó csíkja (ha maradt) eltűnik.
        cancelProjectDrag();
        removeProjectZoomBar();
        if (state.active && state.active.target && !state.active.target.isConnected) {
            state.active = null;
        }
        if (state.editing && state.model) {
            applyModelToPage(state.model);
            if (api.unlockContactLinks) api.unlockContactLinks();
        }
        bindAll();
        if (state.editing) {
            ensureHeroPanel();
            ensureEditTop();
            syncConcertsEditor();
            syncRecordingsEditor();
            renderBar();
        }
    });

    window.addEventListener("site:lang", function () {
        if (!state.authed) return;
        // Nyelvváltás szerkesztés közben: a nyitott mező ÉRVÉNYES értéke a
        // régi nyelv mezőjébe mentődik (a path-ot a megnyitáskor kapta), a
        // piszkozat megmarad, és a bindAll az új nyelv útvonalaira vált.
        if (state.editing && state.active) commitActive();
        if (eListEditor) closeListEditor(false, false);
        renderFab();
        renderEditTop();
        bindAll();
        if (!state.editing) return;
        // A morphSwap az applyLanguage UTÁN állítja be a futó animációt; a
        // következő taskban a végállapotára ugratjuk, majd újrakötünk.
        window.setTimeout(function () {
            if (!state.editing) return;
            if (api.finishMorph) api.finishMorph();
            // A szerkesztett (esetleg még nem publikált) tartalom maradjon a
            // DOM-ban az új nyelven is (a piszkozat nem vész el váltáskor).
            if (state.model) applyModelToPage(state.model);
            bindAll();
            refreshHeroPanel();
            refreshProjectZoomBar();
            renderFab();
            renderEditTop();
            renderBar();
        }, 0);
    });

    api.onAdmin(onAdminChange);

    window.addEventListener("resize", function () {
        if (eListEditor && eListEditor.panel) {
            eListEditor.panel.querySelectorAll(".e-le-area").forEach(autoGrowArea);
            equalizeListBiPairs(eListEditor.panel);
        }
        if (!state.editing || !bar) return;
        try { root.style.setProperty("--edit-bar-h", bar.offsetHeight + "px"); } catch (err) { /* ignore */ }
    });
})();
