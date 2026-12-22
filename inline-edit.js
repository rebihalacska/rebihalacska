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
        host.className = "e-konc ad-scope";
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

    function isElerhetosegPage() {
        return !!document.querySelector("main.page.page-elerhetoseg");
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
        host.className = "e-felv ad-scope";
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
        alt: { hu: "Pethő Rebeka fuvolával", en: "Pethő Rebeka with her flute" }
    };
    var HERO_FOCUS_RE = /^\d{1,3}% \d{1,3}%$/;
    var HERO_MAX_SIDE = 1600;
    var HERO_JPEG_Q = 0.82;
    var HERO_MAX_BYTES = 1536 * 1024;
    var heroPanel = null;
    var heroFileInput = null;
    var heroRefs = {};
    var heroUploading = false;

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
                    : "50% 20%"
            };
        });
        // Elérhetőség: {email, phone, socials:[{name, url}]} (max 3) — a régi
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
        con.socials = con.socials.filter(isObj).slice(0, 3).map(function (s) {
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

        // /eletrajz/: szekciók — kicker címe, bekezdés, listacím, elemek
        // (szöveg + jelölő). Az asztali .e-item és a mobil .e-m-item
        // ugyanazt a modell-útvonalat szerkeszti (azonos index-sorrend).
        function bindEletrajzItem(item, index) {
            if (!item) return;
            var base = "eletrajz.sections." + index;
            setField(item.querySelector(".e-ktitle"), base + ".title." + L, "text", false, 120,
                base + ".title");
            setField(item.querySelector(".e-body"), base + ".text." + L, "text", true, 3000,
                base + ".text");
            setField(item.querySelector(".e-ltitle"), base + ".list.title." + L, "text", false, 120,
                base + ".list.title");
            var lis = item.querySelectorAll(".e-items > li");
            for (var j = 0; j < lis.length; j++) {
                var ib = base + ".list.items." + j;
                setField(lis[j].querySelector(".e-label"), ib + ".label", "text", false, 40);
                setField(lis[j].querySelector(".e-val"), ib + "." + L, "text", false, 300, ib);
            }
        }
        var eDesk = main.querySelectorAll(".e-list .e-item");
        for (var ei = 0; ei < eDesk.length; ei++) bindEletrajzItem(eDesk[ei], ei);
        var eMob = main.querySelectorAll(".e-m-list .e-m-item");
        for (var ej = 0; ej < eMob.length; ej++) bindEletrajzItem(eMob[ej], ej);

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
    // altalanos.hero.src-jébe kerül. A fókusz (object-position) két csúszkával,
    // az alt szöveg a panel mezőjével (altalanos.hero.alt.hu|en) szerkeszthető.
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

    function onHeroFocusInput() {
        var hero = heroModel();
        if (!hero || !heroRefs.fx || !heroRefs.fy) return;
        var x = Math.max(0, Math.min(100, parseInt(heroRefs.fx.input.value, 10) || 0));
        var y = Math.max(0, Math.min(100, parseInt(heroRefs.fy.input.value, 10) || 0));
        hero.focus = x + "% " + y + "%";
        heroRefs.fx.out.textContent = x + "%";
        heroRefs.fy.out.textContent = y + "%";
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
        var f = parseFocus(hero.focus);
        if (heroRefs.fx) {
            heroRefs.fx.input.value = String(f.x);
            heroRefs.fx.out.textContent = f.x + "%";
        }
        if (heroRefs.fy) {
            heroRefs.fy.input.value = String(f.y);
            heroRefs.fy.out.textContent = f.y + "%";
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
        ["change", "fxLabel", "fyLabel"].forEach(function (key) {
            var el = heroRefs[key];
            if (!el) return;
            var hu = el.dataset.huText;
            var en = el.dataset.enText;
            if (hu !== undefined) el.textContent = L === "en" ? en : hu;
        });
    }

    function makeHeroSlider(id, huText, enText) {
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
        input.min = "0";
        input.max = "100";
        input.step = "1";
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
        if (heroPanel && heroPanel.parentNode) heroPanel.parentNode.removeChild(heroPanel);
        heroPanel = null;
        heroFileInput = null;
        heroRefs = {};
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

        var fx = makeHeroSlider("hero-edit-fx", "Fókusz X", "Focus X");
        var fy = makeHeroSlider("hero-edit-fy", "Fókusz Y", "Focus Y");
        fx.input.addEventListener("input", onHeroFocusInput);
        fy.input.addEventListener("input", onHeroFocusInput);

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
        heroPanel.appendChild(fx.wrap);
        heroPanel.appendChild(fy.wrap);
        heroPanel.appendChild(altWrap);
        heroPanel.appendChild(heroFileInput);
        header.appendChild(heroPanel);

        heroRefs = {
            change: change,
            msg: msg,
            fx: { input: fx.input, out: fx.out },
            fy: { input: fy.input, out: fy.out },
            fxLabel: fx.text,
            fyLabel: fy.text,
            alt: altInput,
            altLabel: altLabel
        };
        refreshHeroPanel();
        return heroPanel;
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
    function renderFab() {
        if (!fab) return;
        var lbl = fabLabel();
        fab.dataset.hu = lbl.hu;
        fab.dataset.en = lbl.en;
        fab.setAttribute("data-en", lbl.en);
        fab.textContent = lang() === "en" ? lbl.en : lbl.hu;
        fab.setAttribute("aria-pressed", state.editing ? "true" : "false");
    }
    function makeFab() {
        if (fab) return fab;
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
        header.appendChild(fab);
        renderFab();
        return fab;
    }
    function removeFab() {
        if (fab && fab.parentNode) fab.parentNode.removeChild(fab);
        fab = null;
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

        var publishBtn = document.createElement("button");
        publishBtn.type = "button";
        publishBtn.className = "edit-bar-btn edit-bar-publish";
        publishBtn.addEventListener("click", function (event) {
            event.preventDefault();
            publish();
        });

        var exitBtn = document.createElement("button");
        exitBtn.type = "button";
        exitBtn.className = "edit-bar-btn edit-bar-exit";
        exitBtn.addEventListener("click", function (event) {
            event.preventDefault();
            exitEdit();
        });

        bar.appendChild(info);
        bar.appendChild(preview);
        bar.appendChild(publishBtn);
        bar.appendChild(exitBtn);
        header.appendChild(bar);
        barRefs = { status: status, msg: msg, preview: preview, publish: publishBtn, exit: exitBtn };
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
        setLabel(barRefs.publish, state.publishing ? tr("Közzététel…", "Publishing…") : "Közzététel", state.publishing ? "Publishing…" : "Publish");
        setLabel(barRefs.exit, "Kilépés", "Exit");
        barRefs.publish.disabled = state.publishing || !state.dirty;
        barRefs.publish.setAttribute("aria-busy", state.publishing ? "true" : "false");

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
                try { console.warn("inline editor:", err); } catch (e) { /* ignore */ }
            });
    }

    function exitEdit() {
        // A nyitott mező beírt (még nem Enterrel zárult) szövege ne vesszen
        // el: a piszkozatba mentjük, mielőtt a publikus DOM visszaáll.
        if (state.active) commitActive();
        var modelConcerts = state.model && isObj(state.model.koncertek) ? state.model.koncertek : null;
        var modelRecordings = state.model && isObj(state.model.felvetelek) ? state.model.felvetelek : null;
        var modelContact = state.model && isObj(state.model.elerhetoseg) ? state.model.elerhetoseg : null;
        state.editing = false;
        state.loadToken++;
        unmountConcertsEditor();
        unmountRecordingsEditor();
        root.classList.remove("is-editing");
        if (api.relockContactLinks) api.relockContactLinks();
        renderFab();
        removeBar();
        removeHeroPanel();
        try { root.style.removeProperty("--edit-bar-h"); } catch (err) { /* ignore */ }
        state.message = "";
        // A nyilvános lap (draft=1 nélkül) a szerveren élő tartalmat mutatja:
        // a DOM-ot visszaállítjuk, a piszkozat a localStorage-ban marad.
        if (state.server) {
            applyModelToPage(state.server);
            bindAll();
        }
        // /koncertek/: a naptár a szerkesztett modellel tér vissza (a kal adat
        // frissül a state.model.koncertek-ből: címek, törölt/hozzáadott koncert).
        if (modelConcerts && isKoncertsPage()) {
            if (api.applyConcerts) api.applyConcerts(modelConcerts);
            else api.applySection("koncertek", modelConcerts);
        }
        // /felvetelek/: a felvétel-sávok a szerkesztett modellel jönnek vissza
        // (cím, új/törölt/átrendezett felvétel — az applyFelvetelek újraépíti
        // a .r-page / .m-page-grid sávokat).
        if (modelRecordings && isFelvetelekPage()) {
            api.applySection("felvetelek", modelRecordings);
        }
        // /elerhetoseg/: a linkek (e-mail, telefon, Instagram, Facebook) a
        // szerkesztett modellel térnek vissza — az applyContact a relock után
        // a friss href-et állítja, nem a hidegen hagyott régit.
        if (modelContact && isElerhetosegPage()) {
            api.applySection("elerhetoseg", modelContact);
        }
        state.model = null;
        state.dirty = false;
        state.status = "saved";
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
                renderBar();
                return;
            }
            state.message = (data && data.message) ? data.message
                : tr("A közzététel nem sikerült.", "Publish failed.");
            if (state.dirty) state.status = "draft";
            renderBar();
        }).catch(function () {
            state.publishing = false;
            state.message = tr("Nem érkezett válasz a szervertől.", "No response from the server.");
            renderBar();
        });
    }

    // ── /elerhetoseg/ közösségi linkek: + hozzáadás és × eltávolítás ─────
    // A + jel (2 socialnál a tulipán régi helyén) egy 3. elemet tesz a draft
    // socials listájába ({name:"", url:""}), majd megnyitja a név mezőt; a
    // 3. social × -e visszaveszi a listát 2-re (a + újra megjelenik).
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
        if (!list || list.length >= 3) return;
        list.push({ name: "", url: "" });
        api.applySection("elerhetoseg", state.model.elerhetoseg);
        bindAll();
        onModelChanged();
        // A 3. social név mezőjének megnyitása (a látható nézetben).
        var idx = list.length - 1;
        var names = document.querySelectorAll('.page-elerhetoseg .c-soc[data-social-index="' + idx + '"] .c-soc-name');
        var target = null;
        for (var i = 0; i < names.length; i++) {
            if (visibleInLayout(names[i])) { target = names[i]; break; }
        }
        if (!target && names.length) target = names[0];
        if (target) openField(target);
    }

    function removeContactSocial(idx) {
        if (!state.editing || !state.model) return;
        if (state.active) commitActive();
        var list = contactSocialsArr();
        if (!list || !(idx >= 0 && idx < list.length)) return;
        list.splice(idx, 1);
        api.applySection("elerhetoseg", state.model.elerhetoseg);
        bindAll();
        onModelChanged();
        // A + jel (újra megjelent) kap fókuszt, ha látható.
        var adds = document.querySelectorAll(".page-elerhetoseg .c-social-add");
        for (var i = 0; i < adds.length; i++) {
            if (visibleInLayout(adds[i])) {
                try { adds[i].focus({ preventScroll: true }); } catch (e) { adds[i].focus(); }
                break;
            }
        }
    }

    // ── Események: kattintás a szerkeszthető mezőre (capture) ────────────
    document.addEventListener("click", function (event) {
        if (!state.editing) return;
        if (state.active && state.active.field &&
            (event.target === state.active.field || state.active.field.contains(event.target))) {
            return; // a mezőn belüli kattintás (kurzor, kijelölés) marad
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
            ? event.target.closest(".page-elerhetoseg .c-soc-remove")
            : null;
        if (rmBtn) {
            event.preventDefault();
            event.stopPropagation();
            removeContactSocial(parseInt(rmBtn.getAttribute("data-social-remove"), 10));
            return;
        }
        // A hero képre kattintva (asztali .hero-frame img / mobil .m-page-photo
        // img) fájlválasztó nyílik — a képet kattintással lehet lecserélni.
        var heroImg = event.target && event.target.closest
            ? event.target.closest(".hero-frame img, .m-page-photo img")
            : null;
        if (heroImg) {
            event.preventDefault();
            event.stopPropagation();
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

    // ── Admin-session állapot + hydration események ──────────────────────
    function onAdminChange(ok) {
        state.authed = ok === true;
        if (state.authed) {
            if (!fab) makeFab();
            bindAll();
        } else {
            state.loadToken++;
            var lostConcerts = state.model && isObj(state.model.koncertek) ? state.model.koncertek : null;
            var lostRecordings = state.model && isObj(state.model.felvetelek) ? state.model.felvetelek : null;
            var lostContact = state.model && isObj(state.model.elerhetoseg) ? state.model.elerhetoseg : null;
            if (state.editing) {
                if (state.active) commitActive();
                state.editing = false;
                unmountConcertsEditor();
                unmountRecordingsEditor();
                root.classList.remove("is-editing");
                if (api.relockContactLinks) api.relockContactLinks();
                removeBar();
                // /koncertek/: lejárt munkamenet — a naptár a szerkesztett
                // modellel tér vissza, nem a hidegen hagyott régivel.
                if (lostConcerts && isKoncertsPage() && api.applyConcerts) {
                    api.applyConcerts(lostConcerts);
                }
                // /felvetelek/: ugyanígy a szerkesztett felvétel-modellel.
                if (lostRecordings && isFelvetelekPage()) {
                    api.applySection("felvetelek", lostRecordings);
                }
                // /elerhetoseg/: a linkek a szerkesztett modellel (relock után).
                if (lostContact && isElerhetosegPage()) {
                    api.applySection("elerhetoseg", lostContact);
                }
            }
            removeHeroPanel();
            try { root.style.removeProperty("--edit-bar-h"); } catch (err) { /* ignore */ }
            removeFab();
            clearEditAttrs();
            state.model = null;
            state.server = null;
            state.dirty = false;
            state.status = "saved";
        }
    }

    window.addEventListener("site:hydrated", function () {
        if (!state.authed) return;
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
        renderFab();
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
            renderFab();
            renderBar();
        }, 0);
    });

    api.onAdmin(onAdminChange);

    window.addEventListener("resize", function () {
        if (!state.editing || !bar) return;
        try { root.style.setProperty("--edit-bar-h", bar.offsetHeight + "px"); } catch (err) { /* ignore */ }
    });
})();
