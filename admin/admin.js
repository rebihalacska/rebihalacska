"use strict";
// ── /admin/ lap: belépés, szerkesztő, piszkozat, előnézet, közzététel ─────
// A fejléc Admin sávját / mobil 6. sorát a main.js injektálja; ez a fájl a
// <main class="page page-admin"> belsejét építi. Az api/admin/* szerződés
// változatlan: GET session, POST login, GET content, POST publish,
// POST logout. Kijelentkezve a login nézet, sikeres session-nél az editor.
(function () {
    var main = document.querySelector("main.page-admin");
    if (!main) return;

    var DRAFT_KEY = "rebi_admin_draft_v1";
    var SECTIONS = [
        { id: "altalanos", num: "01", title: "Főoldal", page: "/" },
        { id: "koncertek", num: "02", title: "Koncertek", page: "/koncertek/" },
        { id: "projektek", num: "03", title: "Projektek", page: "/projektek/" },
        { id: "felvetelek", num: "04", title: "Felvételek", page: "/felvetelek/" },
        { id: "eletrajz", num: "05", title: "Életrajz", page: "/eletrajz/" },
        { id: "elerhetoseg", num: "06", title: "Elérhetőség", page: "/elerhetoseg/" }
    ];
    var MONTHS_SHORT = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.",
        "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];
    var EMPTY_TEXT = "Ehhez az oldalhoz még nincs tartalom. Ha meglesz, ide kerül a szerkesztő.";

    // ── Téma (a méretezés a „Megjelenés” szekcióban) ─────────────────────
    // A modell ugyanaz, mint a content/theme.json-é: font kulcs + 6 hex szín.
    // Az alkalmazást a main.js applyTheme()-je végzi (window.rebiTheme).
    var THEME_FONTS = [
        { key: "librebaskerville", name: "Libre Baskerville", family: '"Libre Baskerville", Georgia, "Times New Roman", serif' },
        { key: "ebgaramond", name: "EB Garamond", family: '"EB Garamond", Georgia, "Times New Roman", serif' },
        { key: "newsreader", name: "Newsreader", family: '"Newsreader", Georgia, "Times New Roman", serif' },
        { key: "spectral", name: "Spectral", family: '"Spectral", Georgia, "Times New Roman", serif' },
        { key: "literata", name: "Literata", family: '"Literata", Georgia, "Times New Roman", serif' },
        { key: "lora", name: "Lora", family: '"Lora", Georgia, "Times New Roman", serif' }
    ];
    var THEME_FONT_KEYS = THEME_FONTS.map(function (f) { return f.key; });
    var THEME_COLOR_ROWS = [
        { key: "bg", label: "Háttér" },
        { key: "dim", label: "Süllyedt" },
        { key: "ink", label: "Tinta" },
        { key: "ink2", label: "Halk tinta" },
        { key: "rule", label: "Vonal" },
        { key: "accent", label: "Kiemelés" }
    ];
    var THEME_COLOR_KEYS = THEME_COLOR_ROWS.map(function (r) { return r.key; });
    var THEME_COLOR_VARS = { bg: "--bg", dim: "--dim", ink: "--ink", ink2: "--ink-2", rule: "--rule", accent: "--accent" };
    var THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;
    var THEME_DEFAULT = {
        font: "librebaskerville",
        colors: { bg: "#f4eddf", dim: "#eadfcc", ink: "#221d15", ink2: "#62594a", rule: "#c6b9a1", accent: "#b00d14" }
    };
    var THEME_PRESETS = [
        { key: "vanilia", name: "Vanília", colors: { bg: "#f4eddf", dim: "#eadfcc", ink: "#221d15", ink2: "#62594a", rule: "#c6b9a1", accent: "#b00d14" } },
        { key: "ejszaka", name: "Éjszaka", colors: { bg: "#1c1813", dim: "#2b251d", ink: "#f2ebdc", ink2: "#b7ab95", rule: "#4a4234", accent: "#e2604f" } },
        { key: "kreta-indigo", name: "Kréta–indigó", colors: { bg: "#f3efe4", dim: "#e6dfcc", ink: "#1f2230", ink2: "#565a6b", rule: "#c3bda9", accent: "#283a7a" } },
        { key: "homok-oliv", name: "Homok–olív", colors: { bg: "#f2eddf", dim: "#e5dcc6", ink: "#23261b", ink2: "#5d6249", rule: "#c4bda6", accent: "#4a5a2a" } },
        { key: "csont-tinta", name: "Csont–tinta", colors: { bg: "#f6f3ea", dim: "#e8e1d2", ink: "#14120e", ink2: "#5a5447", rule: "#cbc3b0", accent: "#14120e" } }
    ];
    var THEME_MIN_CONTRAST = 4.5;
    var THEME_MIN_ACCENT_CONTRAST = 3.0;

    var state = {
        view: "loading",
        server: null,
        serverJson: "",
        draft: null,
        draftStored: false,
        dirty: false,
        active: "altalanos",
        openConcert: null,
        openProject: null,
        openFelvetel: null,
        publishing: false,
        published: null,
        notice: null,
        touched: {},
        themeError: null,
        uid: 0,
        loginMsg: "",
        loginBlocked: ""
    };
    var refs = {};

    // A YouTube-mező nyers beírása (lehet teljes link vagy 11 jegyű id): az
    // input ezt mutatja, a modellbe (item.video) mindig a kinyert id kerül.
    // WeakMap: nem szivárog a piszkozat JSON-jába (csak video + title kulcsok).
    var videoRaw = new WeakMap();

    // YouTube-link vagy azonosító → 11 jegyű id (üres string, ha érvénytelen).
    // Elfogadott: puszta id; youtube.com/watch?v=ID; youtu.be/ID;
    // …/embed/ID; …/shorts/ID; …/live/ID (query paraméterekkel is).
    function youTubeId(raw) {
        var s = String(raw == null ? "" : raw).trim();
        if (!s) return "";
        if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
        var host = s.replace(/^https?:\/\//i, "");
        if (!/(^|\/\/|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(host)) return "";
        var m = /(?:youtu\.be\/|\/embed\/|\/shorts\/|\/live\/|[?&]v=)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(s);
        return m ? m[1] : "";
    }

    // ── DOM helpers ───────────────────────────────────────────────────────
    function el(tag, attrs) {
        var node = document.createElement(tag);
        if (attrs) {
            for (var k in attrs) {
                if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
                var v = attrs[k];
                if (v === null || v === undefined || v === false) continue;
                if (k === "class") node.className = v;
                else if (k === "text") node.textContent = v;
                else if (v === true) node.setAttribute(k, "");
                else node.setAttribute(k, String(v));
            }
        }
        for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
        return node;
    }
    function append(node, child) {
        if (child === null || child === undefined || child === false) return;
        if (Array.isArray(child)) { child.forEach(function (c) { append(node, c); }); return; }
        if (typeof child === "string" || typeof child === "number") {
            node.appendChild(document.createTextNode(String(child)));
            return;
        }
        node.appendChild(child);
    }
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    function pad2(n) { return (n < 10 ? "0" : "") + n; }
    function slug(s) { return String(s).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
    function fid(path) { return "ad-f-" + slug(path); }
    function todayIso() {
        var d = new Date();
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
    }
    function hhmm(d) { return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }

    function formatConcertDate(iso) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
        if (!m) return String(iso || "Dátum nélkül");
        var mo = Number(m[2]);
        if (mo < 1 || mo > 12) return String(iso);
        return m[1] + ". " + MONTHS_SHORT[mo - 1] + " " + Number(m[3]) + ".";
    }
    function validDate(s) {
        if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
        var y = Number(s.slice(0, 4)), mo = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
        if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
        var dt = new Date(Date.UTC(y, mo - 1, d));
        return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
    }

    function api(path, opts) {
        var o = { credentials: "same-origin", cache: "no-store" };
        if (opts) for (var k in opts) o[k] = opts[k];
        if (o.body !== undefined && typeof o.body !== "string") {
            o.body = JSON.stringify(o.body);
            o.headers = o.headers || {};
            o.headers["Content-Type"] = "application/json";
        }
        return fetch(path, o).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                return { status: res.status, ok: res.ok, data: data && typeof data === "object" ? data : {} };
            });
        });
    }

    // ── Validálás (a szerver a végső; ez a kliensoldali előszűrő) ────────
    function validateValue(spec, raw) {
        if (!spec) return "";
        var v = raw == null ? "" : String(raw);
        if (spec.type === "members") {
            var lines = v.split("\n").map(function (s) { return s.trim(); })
                .filter(function (s) { return s.length; });
            if (lines.length > 100) return "Túl sok tag (legfeljebb 100).";
            for (var i = 0; i < lines.length; i++) {
                if (lines[i].length > 200) return "Túl hosszú név (legfeljebb 200 karakter).";
            }
            return "";
        }
        if (spec.type === "date") {
            if (!validDate(v)) return "Érvényes dátum szükséges (ÉÉÉÉ-HH-NN).";
            return "";
        }
        if (spec.type === "video") {
            if (!v.trim()) return "Ez a mező nem lehet üres.";
            if (!youTubeId(v)) return "Ez nem YouTube-azonosító.";
            return "";
        }
        if (spec.required && !v.trim()) return "Ez a mező nem lehet üres.";
        if (spec.max && v.length > spec.max) {
            return "Túl hosszú szöveg (legfeljebb " + spec.max + " karakter).";
        }
        if (spec.type === "time" && v.trim() !== "" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
            return "Érvényes időpont szükséges (ÓÓ:PP).";
        }
        if (spec.type === "url" && v.trim() !== "" && !/^https?:\/\/\S+$/i.test(v)) {
            return "Érvénytelen URL (http:// vagy https:// szükséges).";
        }
        if (spec.type === "email" && v !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
            return "Érvénytelen e-mail cím.";
        }
        if (spec.type === "phone" && v !== "" &&
            (!/^[0-9+()\-./\s]+$/.test(v) || v.replace(/\D/g, "").length < 6)) {
            return "Érvénytelen telefonszám.";
        }
        return "";
    }

    // ── Mező-építő (label, input/textarea, hiba + lágy számláló) ─────────
    function autosize(area) {
        if (!area || !area.isConnected) return;
        area.style.height = "auto";
        var h = area.scrollHeight;
        if (h > 0) area.style.height = (h + 2) + "px";
    }
    function autosizeAll(root) {
        if (!root || !root.querySelectorAll) return;
        var areas = root.querySelectorAll("textarea.ad-area");
        for (var i = 0; i < areas.length; i++) autosize(areas[i]);
    }

    function makeField(o) {
        var id = o.id || fid(o.path);
        var tag = o.multiline ? "textarea" : "input";
        var attrs = { id: id, "data-path": o.path, class: o.multiline ? "ad-area" : "ad-input" };
        if (!o.multiline) attrs.type = o.type || "text";
        if (o.placeholder) attrs.placeholder = o.placeholder;
        if (o.maxlength) attrs.maxlength = String(o.maxlength);
        if (o.inputmode) attrs.inputmode = o.inputmode;
        if (o.autocomplete) attrs.autocomplete = o.autocomplete;
        attrs.spellcheck = "false";
        var input = el(tag, attrs);
        input.value = o.value == null ? "" : String(o.value);
        if (o.multiline && o.rows) input.rows = o.rows;

        var errId = "ad-e-" + slug(o.path);
        var err = el("p", { class: "ad-err", id: errId });
        input.setAttribute("aria-describedby", errId);
        var count = el("span", { class: "ad-count", "aria-hidden": "true", hidden: true });
        var labelEl = null;
        if (o.labelText) {
            labelEl = el("label", { class: "ad-tag", "for": id },
                o.srPrefix ? el("span", { class: "sr-only", text: o.srPrefix + " " }) : null,
                o.labelText);
        }
        var wrap = el("div", { class: "ad-field" }, labelEl, input,
            el("div", { class: "ad-field-foot" }, err, count));

        function applyError(msg) {
            if (msg) {
                input.classList.add("is-invalid");
                input.setAttribute("aria-invalid", "true");
                err.textContent = msg;
            } else {
                input.classList.remove("is-invalid");
                input.removeAttribute("aria-invalid");
                err.textContent = "";
            }
        }
        function applyCount(val) {
            var max = o.spec && o.spec.max;
            if (!max || o.spec.type === "date") { count.hidden = true; return; }
            var showAt = Math.floor(max * 0.9);
            if (val.length <= showAt) { count.hidden = true; return; }
            count.hidden = false;
            count.textContent = val.length + " / " + max;
            count.classList.toggle("is-over", val.length > max);
        }
        input.addEventListener("input", function () {
            o.commit(input.value);
            state.touched[o.path] = true;
            applyError(validateValue(o.spec, input.value));
            applyCount(input.value);
            if (o.multiline) autosize(input);
            if (o.after) o.after(input.value);
            markDirty();
        });
        applyCount(input.value);
        if (state.touched[o.path]) applyError(validateValue(o.spec, input.value));
        return { node: wrap, input: input, id: id, err: err };
    }

    function singleRow(labelText, field, helpText) {
        var label = el("label", { class: "ad-label", "for": field.id, text: labelText });
        return el("div", { class: "ad-row" },
            el("div", { class: "ad-row-label" }, label),
            el("div", { class: "ad-row-control" }, field.node,
                helpText ? el("p", { class: "ad-help", text: helpText }) : null));
    }

    function bilingualRow(o) {
        var chip = el("span", { class: "ad-missing", hidden: true, text: "EN hiányzik" });
        var huRef = null, enRef = null;
        var updateChip = function () {
            var hu = huRef ? huRef.value : "";
            var en = enRef ? enRef.value : "";
            chip.hidden = !(hu.trim().length > 0 && en.trim().length === 0);
            if (o.after) o.after();
        };
        var hu = makeField({
            path: o.huPath, value: o.huValue, commit: o.commitHu, spec: o.huSpec,
            multiline: o.multiline, rows: o.rows, type: o.type,
            maxlength: o.maxlength, placeholder: o.placeholder,
            labelText: "HU", srPrefix: o.label, after: updateChip
        });
        var en = makeField({
            path: o.enPath, value: o.enValue, commit: o.commitEn, spec: o.enSpec,
            multiline: o.multiline, rows: o.rows, type: o.type,
            maxlength: o.maxlength, placeholder: o.placeholder,
            labelText: "EN", srPrefix: o.label, after: updateChip
        });
        huRef = hu.input;
        enRef = en.input;
        updateChip();
        return el("div", { class: "ad-row" },
            el("div", { class: "ad-row-label" },
                el("span", { class: "ad-label", text: o.label }), chip),
            el("div", { class: "ad-row-control" },
                el("div", { class: "ad-pair" }, hu.node, en.node)));
    }

    // ── Piszkozat (localStorage) + piszkos állapot ───────────────────────
    function readStoredDraft() {
        try {
            var raw = window.localStorage.getItem(DRAFT_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            var content = parsed && parsed.content;
            if (!validDraftContent(content)) return null;
            return content;
        } catch (e) {
            return null;
        }
    }
    function validDraftContent(c) {
        if (!c || typeof c !== "object" || Array.isArray(c)) return false;
        if (!c.altalanos || typeof c.altalanos !== "object") return false;
        if (!Array.isArray(c.projektek)) return false;
        if (!c.elerhetoseg || typeof c.elerhetoseg !== "object") return false;
        if (!c.koncertek || typeof c.koncertek !== "object" || !Array.isArray(c.koncertek.concerts)) return false;
        // A téma hiányozhat (régi piszkozat) → a normalizeDraft alapértelmezettet ad;
        // ha viszont ott van, objektumnak kell lennie.
        if (c.theme !== undefined && (c.theme === null || typeof c.theme !== "object" || Array.isArray(c.theme))) {
            return false;
        }
        return true;
    }
    function writeStoredDraft(content) {
        try {
            window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
                v: 1, content: content, savedAt: Date.now()
            }));
        } catch (e) { /* quota / privát mód: csendben */ }
    }
    function removeStoredDraft() {
        try { window.localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
    }
    function persistDraft() {
        if (state.dirty) {
            writeStoredDraft(state.draft);
            state.draftStored = false;
        } else if (!state.draftStored) {
            removeStoredDraft();
        }
    }
    function markDirty() {
        state.dirty = JSON.stringify(state.draft) !== state.serverJson;
        if (!state.dirty && !state.draftStored) removeStoredDraft();
        persistDraft();
        updateTabStates();
        syncBar();
    }

    // ── Téma-segédek (normalizálás, alkalmazás, kontraszt, preset-egyezés) ─
    function themeDefault() {
        return { font: THEME_DEFAULT.font, colors: clone(THEME_DEFAULT.colors) };
    }
    function normalizeTheme(raw) {
        if (window.rebiTheme && typeof window.rebiTheme.normalizeTheme === "function") {
            return window.rebiTheme.normalizeTheme(raw);
        }
        var t = raw && typeof raw === "object" ? raw : {};
        var font = typeof t.font === "string" && THEME_FONT_KEYS.indexOf(t.font) !== -1
            ? t.font : THEME_DEFAULT.font;
        var src = t.colors && typeof t.colors === "object" ? t.colors : {};
        var colors = {};
        THEME_COLOR_KEYS.forEach(function (k) {
            var v = src[k];
            colors[k] = typeof v === "string" && THEME_HEX_RE.test(v)
                ? v.toLowerCase() : THEME_DEFAULT.colors[k];
        });
        return { font: font, colors: colors };
    }
    function applyTheme(theme) {
        var t = normalizeTheme(theme);
        if (window.rebiTheme && typeof window.rebiTheme.applyTheme === "function") {
            t = window.rebiTheme.applyTheme(t);
        } else {
            var root = document.documentElement;
            root.setAttribute("data-font", t.font);
            THEME_COLOR_KEYS.forEach(function (k) {
                root.style.setProperty(THEME_COLOR_VARS[k], t.colors[k]);
            });
        }
        return t;
    }
    function setDraftThemeColor(key, value) {
        if (!state.draft || !state.draft.theme) state.draft.theme = themeDefault();
        if (!state.draft.theme.colors || typeof state.draft.theme.colors !== "object") {
            state.draft.theme.colors = clone(THEME_DEFAULT.colors);
        }
        state.draft.theme.colors[key] = value;
    }
    function hexLuminance(hex) {
        var channels = [1, 3, 5].map(function (i) {
            var c = parseInt(hex.slice(i, i + 2), 16) / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    function contrastRatio(hexA, hexB) {
        var a = hexLuminance(hexA);
        var b = hexLuminance(hexB);
        var hi = Math.max(a, b);
        var lo = Math.min(a, b);
        return (hi + 0.05) / (lo + 0.05);
    }
    function colorsMatch(a, b) {
        for (var i = 0; i < THEME_COLOR_KEYS.length; i++) {
            var k = THEME_COLOR_KEYS[i];
            if (String(a[k] || "").toLowerCase() !== String(b[k] || "").toLowerCase()) return false;
        }
        return true;
    }
    function matchingPreset(colors) {
        for (var i = 0; i < THEME_PRESETS.length; i++) {
            if (colorsMatch(colors, THEME_PRESETS[i].colors)) return THEME_PRESETS[i].key;
        }
        return null;
    }
    function fontEntry(key) {
        for (var i = 0; i < THEME_FONTS.length; i++) {
            if (THEME_FONTS[i].key === key) return THEME_FONTS[i];
        }
        return THEME_FONTS[0];
    }
    function validateThemeModel(theme) {
        var t = theme && typeof theme === "object" ? theme : {};
        if (typeof t.font !== "string" || THEME_FONT_KEYS.indexOf(t.font) === -1) {
            return { section: "appearance", path: "theme.font", message: "Érvénytelen betűcsalád." };
        }
        var colors = t.colors && typeof t.colors === "object" ? t.colors : {};
        for (var i = 0; i < THEME_COLOR_ROWS.length; i++) {
            var k = THEME_COLOR_ROWS[i].key;
            var v = colors[k];
            if (typeof v !== "string" || !THEME_HEX_RE.test(v)) {
                return { section: "appearance", path: "theme.colors." + k, message: "Érvénytelen szín (pl. #f4eddf)." };
            }
        }
        if (contrastRatio(colors.ink, colors.bg) < THEME_MIN_CONTRAST) {
            return {
                section: "appearance", path: "theme.colors.ink",
                message: "A tinta és a háttér kontrasztja 4.5:1 alatt van."
            };
        }
        return null;
    }

    function normalizeDraft(c) {
        if (!c.altalanos || typeof c.altalanos !== "object") c.altalanos = {};
        if (!c.altalanos.intro || typeof c.altalanos.intro !== "object") c.altalanos.intro = {};
        if (typeof c.altalanos.intro.hu !== "string") c.altalanos.intro.hu = "";
        if (typeof c.altalanos.intro.en !== "string") c.altalanos.intro.en = "";
        if (!Array.isArray(c.projektek)) c.projektek = [];
        if (!c.elerhetoseg || typeof c.elerhetoseg !== "object") c.elerhetoseg = {};
        if (!c.koncertek || typeof c.koncertek !== "object") c.koncertek = {};
        if (!Array.isArray(c.koncertek.concerts)) c.koncertek.concerts = [];
        if (!c.felvetelek || typeof c.felvetelek !== "object") c.felvetelek = { items: [] };
        if (!Array.isArray(c.felvetelek.items)) c.felvetelek.items = [];
        c.felvetelek.items = c.felvetelek.items.map(function (it) {
            var item = it && typeof it === "object" ? it : {};
            var t = item.title && typeof item.title === "object" ? item.title : {};
            return {
                video: typeof item.video === "string" ? item.video : "",
                title: {
                    hu: typeof t.hu === "string" ? t.hu : "",
                    en: typeof t.en === "string" ? t.en : ""
                }
            };
        });
        if (!c.eletrajz || typeof c.eletrajz !== "object") c.eletrajz = { items: [] };
        if (!Array.isArray(c.eletrajz.items)) c.eletrajz.items = [];
        // A téma (betű + 6 szín) a piszkozat része; hiányában alapértelmezett.
        c.theme = normalizeTheme(c.theme);
        return c;
    }

    // ── Szekciófülek állapotsora ─────────────────────────────────────────
    function missingPair(hu, en) {
        var h = typeof hu === "string" ? hu.trim() : "";
        var e = typeof en === "string" ? en.trim() : "";
        return h && !e ? 1 : 0;
    }
    function tabStateFor(id) {
        var d = state.draft || {};
        if (id === "altalanos") {
            var intro = (d.altalanos && d.altalanos.intro) || {};
            var hu = typeof intro.hu === "string" ? intro.hu.trim() : "";
            var en = typeof intro.en === "string" ? intro.en.trim() : "";
            return hu && !en ? { text: "1 hiányos fordítás", warn: true }
                : { text: "Bemutatkozás", warn: false };
        }
        if (id === "koncertek") {
            var list = d.koncertek && Array.isArray(d.koncertek.concerts) ? d.koncertek.concerts : [];
            var miss = 0;
            list.forEach(function (c) {
                if (!c || typeof c !== "object") return;
                miss += missingPair(c.title, c.title_en);
                miss += missingPair(c.city, c.city_en);
                miss += missingPair(c.place, c.place_en);
                miss += missingPair(c.collaborators, c.collaborators_en);
                miss += missingPair(c.text, c.text_en);
                var prog = Array.isArray(c.programme) ? c.programme : [];
                prog.forEach(function (p) {
                    if (!p) return;
                    miss += missingPair(p.composer, p.composer_en);
                    miss += missingPair(p.work, p.work_en);
                });
            });
            var text = list.length + " koncert";
            if (miss) text += " · " + miss + " hiányos fordítás";
            return { text: text, warn: miss > 0 };
        }
        if (id === "projektek") {
            var pl = Array.isArray(d.projektek) ? d.projektek : [];
            return { text: pl.length + " projekt", warn: false };
        }
        if (id === "felvetelek") {
            var fl = d.felvetelek && Array.isArray(d.felvetelek.items) ? d.felvetelek.items : [];
            var fmiss = 0;
            fl.forEach(function (it) {
                var ft = it && it.title && typeof it.title === "object" ? it.title : {};
                fmiss += missingPair(ft.hu, ft.en);
            });
            var ftext = fl.length ? fl.length + " felvétel" : "Üres";
            if (fmiss) ftext += " · " + fmiss + " hiányos fordítás";
            return { text: ftext, warn: fmiss > 0 };
        }
        if (id === "eletrajz") {
            var el2 = d.eletrajz && Array.isArray(d.eletrajz.items) ? d.eletrajz.items : [];
            return { text: el2.length ? el2.length + " elem" : "Üres", warn: false };
        }
        var c6 = d.elerhetoseg || {};
        var ok = 0;
        ["email", "phone", "instagram", "facebook"].forEach(function (k) {
            if (typeof c6[k] === "string" && c6[k].trim().length) ok++;
        });
        return { text: ok + " / 4 mező", warn: ok < 4 };
    }
    function updateTabStates() {
        if (!refs.tabs) return;
        SECTIONS.forEach(function (sec) {
            var btn = refs.tabs.querySelector('.ad-tab[data-sec="' + sec.id + '"]');
            if (!btn) return;
            var st = tabStateFor(sec.id);
            var stateEl = btn.querySelector(".ad-tab-state");
            if (stateEl) {
                stateEl.textContent = st.text;
                stateEl.classList.toggle("is-warn", !!st.warn);
            }
            if (state.active === sec.id) btn.setAttribute("aria-current", "page");
            else btn.removeAttribute("aria-current");
        });
    }

    // ── Nézetek ──────────────────────────────────────────────────────────
    function tulipSvg() {
        var NS = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(NS, "svg");
        svg.setAttribute("class", "ad-tulip");
        svg.setAttribute("viewBox", "0 0 100 100");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        svg.innerHTML = '<g transform="translate(10 6) scale(0.8)">' +
                '<path d="M50 56 C65 41.6 62.9 24.3 50 8 C37.1 24.3 35 41.6 50 56Z"/>' +
                '<path d="M50 56 C50.6 37.8 38.9 26.3 21 21 C22.8 39.5 32 53.2 50 56Z"/>' +
                '<path d="M50 56 C68 53.2 77.2 39.5 79 21 C61.1 26.3 49.4 37.8 50 56Z"/>' +
                '<path d="M38 46 C40 54 44 58 50 58 C56 58 60 54 62 46 C58 50 54 51 50 51 C46 51 42 50 38 46Z"/>' +
                '<path d="M47.6 57 C46.4 68 46 77 46.8 87 L53.2 87 C54 77 53.6 68 52.4 57Z"/>' +
                '<path d="M48.5 78 C42.1 66.3 30 61.5 16 62 C24.1 73.4 35.4 80.1 48.5 78Z"/>' +
                '<path d="M51.5 70 C65.3 69.4 76.4 60.6 84 48 C69.5 50.4 57.2 57.4 51.5 70Z"/>' +
                '</g>';
        return svg;
    }

    function renderLoading() {
        state.view = "loading";
        refs = {};
        main.replaceChildren(
            el("div", { class: "ad-bar" },
                el("div", { class: "ad-bar-left" },
                    el("h1", { class: "ad-title", text: "Admin" }),
                    el("p", { class: "ad-sub", text: "Pethő Rebeka honlapja" })),
                el("div", { class: "ad-bar-right" },
                    el("span", { class: "ad-status", text: "Betöltés…", role: "status", "aria-live": "polite" })))
        );
    }

    function renderEditorError() {
        state.view = "loading";
        refs = {};
        var retry = el("button", { class: "ad-linkbtn ad-danger", type: "button", text: "Újrapróbálom" });
        retry.addEventListener("click", function () { loadEditor(); });
        main.replaceChildren(
            el("div", { class: "ad-bar" },
                el("div", { class: "ad-bar-left" },
                    el("h1", { class: "ad-title", text: "Admin" }),
                    el("p", { class: "ad-sub", text: "Pethő Rebeka honlapja" }))),
            el("div", { class: "ad-notice is-error", role: "alert" },
                el("p", { text: "A tartalom betöltése nem sikerült. Ellenőrizd a hálózatot, majd próbáld újra." }),
                retry)
        );
    }

    function renderLogin() {
        state.view = "login";
        refs = {};
        var inner = el("div", { class: "ad-login-inner" });
        var lockup = el("div", { class: "ad-login-lockup" });
        lockup.appendChild(tulipSvg());
        var head = el("div", { class: "ad-login-heading" });
        head.appendChild(el("h1", { class: "ad-login-title", text: "Admin" }));
        head.appendChild(el("p", { class: "ad-login-sub", text: "Csak Rebekának." }));
        lockup.appendChild(head);
        inner.appendChild(lockup);
        if (state.loginBlocked) {
            inner.appendChild(el("p", { class: "ad-login-note", text: state.loginBlocked }));
        } else {
            var input = el("input", {
                id: "ad-pw", class: "ad-input", name: "password", type: "password",
                autocomplete: "current-password", required: true, "aria-describedby": "ad-login-msg",
                spellcheck: "false"
            });
            var label = el("label", { class: "ad-label", "for": "ad-pw", text: "Jelszó" });
            var btn = el("button", { class: "ad-btn", type: "submit", text: "Belépés" });
            var msg = el("p", {
                class: "ad-login-msg", id: "ad-login-msg", role: "status",
                "aria-live": "polite", text: state.loginMsg || ""
            });
            var form = el("form", { class: "ad-login-form", novalidate: true }, label, input, btn, msg);
            form.addEventListener("submit", function (event) {
                event.preventDefault();
                submitLogin(input, msg, btn);
            });
            inner.appendChild(form);
        }
        main.replaceChildren(el("section", { class: "ad-login", "aria-label": "Admin belépés" }, inner));
        var pw = main.querySelector("#ad-pw");
        if (pw) { try { pw.focus({ preventScroll: true }); } catch (e) { pw.focus(); } }
    }
    function showLoginBlocked(text) {
        state.loginBlocked = text;
        state.loginMsg = "";
        renderLogin();
    }

    function submitLogin(input, msg, btn) {
        var pw = input.value;
        if (!pw) {
            msg.textContent = "Hibás jelszó.";
            input.focus();
            return;
        }
        msg.textContent = "";
        btn.disabled = true;
        var prevLabel = btn.textContent;
        btn.textContent = "Belépés…";
        api("/api/admin/login", { method: "POST", body: { password: pw } }).then(function (r) {
            btn.disabled = false;
            btn.textContent = prevLabel;
            if (r.ok && r.data && r.data.ok === true) {
                state.loginMsg = "";
                state.loginBlocked = "";
                window.dispatchEvent(new CustomEvent("admin:session", { detail: { ok: true } }));
                loadEditor();
                return;
            }
            if (r.status === 503) {
                showLoginBlocked("Az admin jelszava még nincs beállítva. Szólj Andrásnak.");
                return;
            }
            if (r.status === 429) {
                msg.textContent = "Túl sok próbálkozás. Próbáld újra 15 perc múlva.";
                input.value = "";
                input.focus();
                return;
            }
            msg.textContent = "Hibás jelszó.";
            input.value = "";
            input.focus();
        }).catch(function () {
            btn.disabled = false;
            btn.textContent = prevLabel;
            msg.textContent = "Hálózati hiba. Próbáld újra.";
        });
    }

    function syncBar() {
        if (state.view !== "editor" || !refs.statusDesk) return;
        var statusText;
        if (state.dirty) statusText = "Mentetlen változás";
        else if (state.published) statusText = "Közzétéve · " + hhmm(state.published);
        else statusText = state.notice && state.notice.kind === "info" ? "Minden mentve" : "Minden mentve";
        var cls = "ad-status" + (state.dirty ? " is-dirty" : (state.published ? " is-published" : ""));

        [refs.statusDesk, refs.statusMob].forEach(function (node) {
            if (!node) return;
            node.className = cls;
            node.replaceChildren(
                el("span", { class: "ad-dot", "aria-hidden": "true", hidden: !state.dirty }),
                el("span", { text: statusText })
            );
        });
        if (refs.live) refs.live.textContent = statusText;

        [refs.publishDesk, refs.publishMob].forEach(function (btn) {
            if (!btn) return;
            btn.disabled = !state.dirty || state.publishing;
            btn.textContent = state.publishing ? "Közzététel…" : "Közzététel";
            if (state.publishing) btn.setAttribute("aria-busy", "true");
            else btn.removeAttribute("aria-busy");
        });

        var href = previewHref();
        [refs.previewDesk, refs.previewMob].forEach(function (a) {
            if (a) a.setAttribute("href", href);
        });

        var hasDraft = state.dirty || state.draftStored;
        [refs.discardDesk, refs.discardMfoot].forEach(function (b) {
            if (b) b.hidden = !hasDraft;
        });
    }

    function previewHref() {
        var sec = SECTIONS[0];
        SECTIONS.forEach(function (s) { if (s.id === state.active) sec = s; });
        var href = sec.page + "?draft=1";
        if (document.documentElement.getAttribute("lang") === "en") href += "&lang=en";
        return href;
    }

    function renderNotice() {
        if (!refs.notice) return;
        if (!state.notice) {
            refs.notice.hidden = true;
            refs.notice.className = "ad-notice";
            refs.notice.removeAttribute("role");
            refs.notice.replaceChildren();
            return;
        }
        var isError = state.notice.kind === "error";
        refs.notice.hidden = false;
        refs.notice.className = "ad-notice " + (isError ? "is-error" : "is-info");
        refs.notice.setAttribute("role", isError ? "alert" : "status");
        var kids = [el("p", { text: state.notice.text })];
        if (state.notice.retry) {
            var retry = el("button", {
                class: "ad-linkbtn" + (isError ? " ad-danger" : ""),
                type: "button", text: "Újrapróbálom"
            });
            retry.addEventListener("click", publish);
            kids.push(retry);
        }
        refs.notice.replaceChildren.apply(refs.notice, kids);
    }

    // ── Megjelenés szekció (a fül-tartalom ALATT, mindig látható) ────────
    function clearThemeError() {
        if (!state.themeError) return;
        state.themeError = null;
        if (refs.colorRows) {
            THEME_COLOR_KEYS.forEach(function (k) {
                var entry = refs.colorRows[k];
                if (entry) entry.hex.classList.remove("is-invalid");
            });
        }
    }
    function updateContrast(colors) {
        if (!refs.contrast) return;
        Object.keys(refs.contrast).forEach(function (k) {
            var entry = refs.contrast[k];
            var ratio = contrastRatio(colors[k], colors.bg);
            var ok = ratio >= entry.min;
            entry.val.textContent = ratio.toFixed(1) + ":1";
            entry.node.classList.toggle("is-ok", ok);
            entry.node.classList.toggle("is-bad", !ok);
            entry.node.setAttribute("data-ratio", ratio.toFixed(2));
            entry.node.setAttribute("title", ok ? "Megfelelő kontraszt" : "Alacsony kontraszt");
        });
    }
    function refreshAppearance(opts) {
        if (!refs.appearanceFontName || !state.draft || !state.draft.theme) return;
        var o = opts || {};
        var theme = state.draft.theme;
        var colors = theme.colors;
        refs.appearanceFontName.textContent = fontEntry(theme.font).name.toUpperCase();
        THEME_FONTS.forEach(function (f) {
            var card = refs.fontCards && refs.fontCards[f.key];
            if (!card) return;
            var on = f.key === theme.font;
            card.setAttribute("aria-pressed", on ? "true" : "false");
            card.classList.toggle("is-selected", on);
        });
        var matched = matchingPreset(colors);
        THEME_PRESETS.forEach(function (p) {
            var card = refs.presetCards && refs.presetCards[p.key];
            if (!card) return;
            var on = p.key === matched;
            card.setAttribute("aria-pressed", on ? "true" : "false");
            card.classList.toggle("is-selected", on);
        });
        if (refs.customSwatch) refs.customSwatch.style.backgroundColor = colors.bg;
        THEME_COLOR_KEYS.forEach(function (k) {
            var dot = refs.customDots && refs.customDots[k];
            if (dot) dot.style.backgroundColor = colors[k];
        });
        if (refs.customCard) {
            var customOn = matched === null;
            refs.customCard.classList.toggle("is-selected", customOn);
            refs.customCard.setAttribute("data-selected", customOn ? "true" : "false");
        }
        THEME_COLOR_ROWS.forEach(function (row) {
            var entry = refs.colorRows && refs.colorRows[row.key];
            if (!entry) return;
            var val = colors[row.key];
            entry.pick.value = val;
            if (entry.hex !== o.activeHex) {
                entry.hex.value = val;
                var errHere = !!(state.themeError && state.themeError.path === "theme.colors." + row.key);
                entry.hex.classList.toggle("is-invalid", errHere);
            }
        });
        updateContrast(colors);
    }
    function selectFont(key) {
        if (!state.draft || !state.draft.theme) return;
        if (THEME_FONT_KEYS.indexOf(key) === -1) return;
        state.draft.theme.font = key;
        clearThemeError();
        applyTheme(state.draft.theme);
        refreshAppearance();
        markDirty();
    }
    function selectPreset(key) {
        var preset = null;
        THEME_PRESETS.forEach(function (p) { if (p.key === key) preset = p; });
        if (!preset || !state.draft) return;
        if (!state.draft.theme) state.draft.theme = themeDefault();
        state.draft.theme.colors = clone(preset.colors);
        clearThemeError();
        applyTheme(state.draft.theme);
        refreshAppearance();
        markDirty();
    }
    function resetTheme() {
        if (!state.draft) return;
        state.draft.theme = themeDefault();
        clearThemeError();
        applyTheme(state.draft.theme);
        refreshAppearance();
        markDirty();
    }

    function buildAppearance() {
        var section = el("section", {
            class: "ad-appearance", id: "megjelenes",
            "aria-labelledby": "ad-appearance-title"
        });
        var fontName = el("p", { class: "ad-appearance-sub", id: "ad-appearance-font", text: "" });
        var reset = el("button", {
            class: "ad-linkbtn ad-appearance-reset", type: "button", text: "Visszaállítás",
            "aria-label": "Téma visszaállítása alapértelmezésre (Vanília, Libre Baskerville)"
        });
        reset.addEventListener("click", resetTheme);
        section.appendChild(el("div", { class: "ad-appearance-head" },
            el("div", { class: "ad-appearance-headtext" },
                el("h2", { class: "ad-appearance-title", id: "ad-appearance-title", text: "Megjelenés" }),
                fontName),
            reset));
        refs.appearanceFontName = fontName;

        // Betűk: 6 kártya, mindegyik a saját családjával renderelt mintával.
        refs.fontCards = {};
        var fontsGrid = el("div", { class: "ad-fonts", role: "group", "aria-label": "Betűcsalád" });
        THEME_FONTS.forEach(function (f) {
            var card = el("button", {
                class: "ad-font-card", type: "button", "data-font": f.key,
                "aria-pressed": "false"
            });
            card.style.fontFamily = f.family;
            card.appendChild(el("span", { class: "ad-font-name", text: f.name }));
            card.appendChild(el("span", { class: "ad-font-title", text: "Pethő Rebeka" }));
            card.appendChild(el("span", { class: "ad-font-meta", text: "fuvola · Koncertek — 2026. március 14." }));
            card.appendChild(el("span", {
                class: "ad-font-prose",
                text: "A hajnali próba után a terem csendje még sokáig velünk maradt."
            }));
            card.appendChild(el("span", { class: "ad-font-specimens" },
                el("span", { class: "ad-font-bold", text: "Bold" }),
                el("span", { class: "ad-font-italic", text: "dőlt" })));
            card.addEventListener("click", function () { selectFont(f.key); });
            refs.fontCards[f.key] = card;
            fontsGrid.appendChild(card);
        });
        section.appendChild(el("div", { class: "ad-appearance-block" },
            el("h3", { class: "ad-appearance-h", text: "Betűk" }),
            fontsGrid));

        // Színkombinációk: 5 preset + „Egyedi” kártya (a jelenlegi színekkel).
        refs.presetCards = {};
        var presetsGrid = el("div", { class: "ad-presets", role: "group", "aria-label": "Színkombinációk" });
        THEME_PRESETS.forEach(function (p) {
            var card = el("button", {
                class: "ad-preset", type: "button", "data-preset": p.key, "aria-pressed": "false"
            });
            card.appendChild(el("span", { class: "ad-preset-name", text: p.name }));
            var swatch = el("span", { class: "ad-preset-swatch" });
            swatch.style.backgroundColor = p.colors.bg;
            THEME_COLOR_KEYS.forEach(function (k) {
                var dot = el("i", { class: "ad-preset-dot", "aria-hidden": "true" });
                dot.style.backgroundColor = p.colors[k];
                swatch.appendChild(dot);
            });
            card.appendChild(swatch);
            card.addEventListener("click", function () { selectPreset(p.key); });
            refs.presetCards[p.key] = card;
            presetsGrid.appendChild(card);
        });
        var customCard = el("div", {
            class: "ad-preset ad-preset--custom", "data-preset": "egyedi", role: "status",
            "aria-label": "Egyedi színkombináció"
        });
        customCard.appendChild(el("span", { class: "ad-preset-name", text: "Egyedi" }));
        var customSwatch = el("span", { class: "ad-preset-swatch" });
        var customDots = {};
        THEME_COLOR_KEYS.forEach(function (k) {
            var dot = el("i", { class: "ad-preset-dot", "aria-hidden": "true" });
            customSwatch.appendChild(dot);
            customDots[k] = dot;
        });
        customCard.appendChild(customSwatch);
        refs.customCard = customCard;
        refs.customSwatch = customSwatch;
        refs.customDots = customDots;
        presetsGrid.appendChild(customCard);
        section.appendChild(el("div", { class: "ad-appearance-block" },
            el("h3", { class: "ad-appearance-h", text: "Színkombinációk" }),
            presetsGrid));

        // Egyéni színek: 6 sor (color picker + hex mező) + kontraszt-kijelzés.
        refs.colorRows = {};
        var colorsBox = el("div", { class: "ad-colors" });
        THEME_COLOR_ROWS.forEach(function (row) {
            var id = "ad-color-" + row.key;
            var pick = el("input", {
                class: "ad-color-pick", type: "color", id: id, "data-color-key": row.key,
                "aria-label": row.label + " színe"
            });
            var hex = el("input", {
                class: "ad-input ad-hex", type: "text", maxlength: "7",
                pattern: "#[0-9a-fA-F]{6}", spellcheck: "false", autocomplete: "off",
                "data-path": "theme.colors." + row.key, "data-color-hex": row.key,
                "aria-label": row.label + " hex kód", placeholder: "#rrggbb"
            });
            pick.addEventListener("input", function () {
                var v = String(pick.value || "").toLowerCase();
                if (!THEME_HEX_RE.test(v)) return;
                setDraftThemeColor(row.key, v);
                clearThemeError();
                hex.value = v;
                hex.classList.remove("is-invalid");
                applyTheme(state.draft.theme);
                refreshAppearance({ activeHex: hex });
                markDirty();
            });
            hex.addEventListener("input", function () {
                var raw = String(hex.value || "");
                if (THEME_HEX_RE.test(raw)) {
                    hex.classList.remove("is-invalid");
                    clearThemeError();
                    setDraftThemeColor(row.key, raw.toLowerCase());
                    applyTheme(state.draft.theme);
                    refreshAppearance({ activeHex: hex });
                    markDirty();
                } else {
                    hex.classList.add("is-invalid");
                }
            });
            hex.addEventListener("blur", function () {
                var raw = String(hex.value || "").trim();
                if (THEME_HEX_RE.test(raw)) {
                    hex.value = raw.toLowerCase();
                    hex.classList.remove("is-invalid");
                }
            });
            colorsBox.appendChild(el("div", { class: "ad-color-row" },
                el("label", { class: "ad-label", "for": id, text: row.label }),
                pick,
                hex));
            refs.colorRows[row.key] = { pick: pick, hex: hex };
        });
        section.appendChild(el("div", { class: "ad-appearance-block" },
            el("h3", { class: "ad-appearance-h", text: "Egyéni színek" }),
            colorsBox));

        refs.contrast = {};
        var contrastBox = el("div", {
            class: "ad-contrast", role: "group", "aria-label": "Kontrasztarányok (WCAG)"
        });
        [
            { key: "ink", label: "Tinta / háttér", min: THEME_MIN_CONTRAST },
            { key: "ink2", label: "Halk tinta / háttér", min: THEME_MIN_CONTRAST },
            { key: "accent", label: "Kiemelés / háttér", min: THEME_MIN_ACCENT_CONTRAST }
        ].forEach(function (c) {
            var valEl = el("span", { class: "ad-contrast-val", text: "" });
            var item = el("p", { class: "ad-contrast-item", "data-contrast": c.key },
                el("span", { class: "ad-contrast-label", text: c.label }), valEl);
            contrastBox.appendChild(item);
            refs.contrast[c.key] = { node: item, val: valEl, min: c.min };
        });
        section.appendChild(contrastBox);

        refreshAppearance();
        return section;
    }

    // ── Editor váz ───────────────────────────────────────────────────────
    function buildEditor() {
        state.view = "editor";
        state.touched = {};
        state.publishing = false;
        state.notice = null;
        refs = {};

        refs.statusDesk = el("span", { class: "ad-status", "aria-hidden": "true" });
        refs.statusMob = el("span", { class: "ad-status", "aria-hidden": "true" });
        refs.discardDesk = el("button", {
            class: "ad-linkbtn ad-danger", type: "button", text: "Eldobás",
            "aria-label": "Piszkozat eldobása"
        });
        refs.previewDesk = el("a", {
            class: "ad-linkbtn", href: "/?draft=1", target: "_blank", rel: "noopener", text: "Előnézet"
        });
        refs.publishDesk = el("button", { class: "ad-btn", type: "button", text: "Közzététel" });
        refs.logoutDesk = el("button", { class: "ad-linkbtn", type: "button", text: "Kijelentkezés" });

        refs.previewMob = el("a", {
            class: "ad-linkbtn", href: "/?draft=1", target: "_blank", rel: "noopener", text: "Előnézet"
        });
        refs.publishMob = el("button", { class: "ad-btn", type: "button", text: "Közzététel" });
        refs.discardMfoot = el("button", { class: "ad-linkbtn ad-danger", type: "button", text: "Piszkozat eldobása" });
        refs.logoutMfoot = el("button", { class: "ad-linkbtn", type: "button", text: "Kijelentkezés" });

        refs.notice = el("div", { class: "ad-notice", hidden: true });
        refs.tabs = el("nav", { class: "ad-tabs", "aria-label": "Szekciók" });
        refs.editor = el("div", {
            class: "ad-editor", id: "ad-editor", role: "region", tabindex: "-1"
        });
        refs.live = el("p", { class: "sr-only", id: "ad-status-live", role: "status", "aria-live": "polite" });

        SECTIONS.forEach(function (sec) {
            var btn = el("button", {
                class: "ad-tab", type: "button", id: "ad-tab-" + sec.id, "data-sec": sec.id
            },
                el("span", { class: "ad-tab-num", text: sec.num }),
                el("span", { class: "ad-tab-title", text: sec.title }),
                el("span", { class: "ad-tab-state" }));
            btn.addEventListener("click", function () { selectSection(sec.id); });
            refs.tabs.appendChild(btn);
        });

        [refs.logoutDesk, refs.logoutMfoot].forEach(function (b) {
            b.addEventListener("click", doLogout);
        });
        [refs.discardDesk, refs.discardMfoot].forEach(function (b) {
            b.addEventListener("click", discardDraft);
        });
        [refs.publishDesk, refs.publishMob].forEach(function (b) {
            b.addEventListener("click", publish);
        });

        var bar = el("div", { class: "ad-bar" },
            el("div", { class: "ad-bar-left" },
                el("h1", { class: "ad-title", text: "Admin" }),
                el("p", { class: "ad-sub", text: "Pethő Rebeka honlapja" })),
            el("div", { class: "ad-bar-right" },
                refs.statusDesk, refs.discardDesk, refs.previewDesk, refs.publishDesk, refs.logoutDesk));
        var mfoot = el("div", { class: "ad-mfoot" }, refs.discardMfoot, refs.logoutMfoot);
        var mbar = el("div", { class: "ad-mbar" }, refs.statusMob, refs.previewMob, refs.publishMob);

        main.replaceChildren(bar, refs.notice, refs.tabs, refs.editor, mfoot, mbar, refs.live);

        state.draft.theme = normalizeTheme(state.draft.theme);
        applyTheme(state.draft.theme);
        refs.appearance = buildAppearance();
        refs.editor.after(refs.appearance);

        updateTabStates();
        renderSection();
        syncBar();
        renderNotice();
    }

    function selectSection(id) {
        if (state.active === id) return;
        state.active = id;
        updateTabStates();
        renderSection();
        syncBar();
        if (refs.tabs) {
            var top = refs.tabs.getBoundingClientRect().top + (window.pageYOffset || 0);
            if ((window.pageYOffset || 0) > top) window.scrollTo(0, top);
        }
    }

    function renderSection() {
        if (!refs.editor) return;
        var nodes;
        if (state.active === "altalanos") nodes = renderAltalanos();
        else if (state.active === "koncertek") nodes = renderKoncertek();
        else if (state.active === "projektek") nodes = renderProjektek();
        else if (state.active === "felvetelek") nodes = renderFelvetelek();
        else if (state.active === "eletrajz") nodes = renderEmpty();
        else nodes = renderElerhetoseg();
        refs.editor.replaceChildren.apply(refs.editor, nodes);
        refs.editor.setAttribute("aria-labelledby", "ad-tab-" + state.active);
        autosizeAll(refs.editor);
    }
    function rerenderSection(focusId) {
        renderSection();
        updateTabStates();
        syncBar();
        if (focusId) focusFocus(focusId);
    }
    function focusFocus(focusId) {
        var node = main.querySelector('[data-focus-id="' + focusId + '"]');
        if (node && !node.disabled) {
            try { node.focus({ preventScroll: false }); } catch (e) { node.focus(); }
            return true;
        }
        return false;
    }
    function focusPath(path) {
        var node = main.querySelector('[data-path="' + path + '"]');
        if (node) {
            try { node.focus({ preventScroll: false }); } catch (e) { node.focus(); }
        }
    }

    function renderEmpty() {
        return [el("div", { class: "ad-empty" }, el("p", { text: EMPTY_TEXT }))];
    }

    // ── 01 Főoldal ───────────────────────────────────────────────────────
    function renderAltalanos() {
        var sec = state.draft.altalanos;
        var intro = sec.intro;
        return [
            bilingualRow({
                label: "Bemutatkozás",
                huPath: "altalanos.intro.hu", enPath: "altalanos.intro.en",
                huValue: intro.hu, enValue: intro.en,
                commitHu: function (v) { intro.hu = v; },
                commitEn: function (v) { intro.en = v; },
                huSpec: { max: 3000, required: true },
                enSpec: { max: 3000 },
                multiline: true, rows: 6
            })
        ];
    }

    // ── 02 Koncertek ─────────────────────────────────────────────────────
    function sortedConcertEntries() {
        var arr = state.draft.koncertek && Array.isArray(state.draft.koncertek.concerts)
            ? state.draft.koncertek.concerts : [];
        return arr.map(function (c, i) { return { c: c, i: i }; }).sort(function (a, b) {
            var da = a.c && typeof a.c.date === "string" ? a.c.date : "";
            var db = b.c && typeof b.c.date === "string" ? b.c.date : "";
            if (da !== db) return da < db ? -1 : 1;
            return a.i - b.i;
        });
    }

    function renderKoncertek() {
        var container = state.draft.koncertek;
        if (!Array.isArray(container.concerts)) container.concerts = [];
        var entries = sortedConcertEntries();
        var nodes = [];
        var groups = [];
        entries.forEach(function (e) {
            var y = e.c && typeof e.c.date === "string" && /^\d{4}/.test(e.c.date)
                ? e.c.date.slice(0, 4) : "—";
            if (!groups.length || groups[groups.length - 1].year !== y) {
                groups.push({ year: y, items: [] });
            }
            groups[groups.length - 1].items.push(e);
        });
        groups.forEach(function (g) {
            nodes.push(el("h2", { class: "ad-year" },
                el("span", { class: "ad-year-num", text: g.year + " " }),
                el("span", { class: "ad-year-count", text: g.items.length + " koncert" })));
            var listEl = el("ul", { class: "ad-list" });
            g.items.forEach(function (e) { listEl.appendChild(concertItem(e.c, e.i)); });
            nodes.push(listEl);
        });
        if (!entries.length) {
            nodes.push(el("div", { class: "ad-empty" },
                el("p", { text: "Még nincs koncert. Az „+ Új koncert” gombbal vehetsz fel egyet." })));
        }
        var addBtn = el("button", {
            class: "ad-add", type: "button", text: "+ Új koncert", "data-focus-id": "concert-add"
        });
        addBtn.addEventListener("click", addConcert);
        nodes.push(addBtn);
        return nodes;
    }

    function concertItem(c, idx) {
        var open = state.openConcert === c;
        var uid = ++state.uid;
        var bodyId = "ad-cbody-" + uid;
        var meta = formatConcertDate(c.date) + (c.time ? " · " + c.time : "");
        var titleText = (c.title || "").trim() || "Cím nélküli koncert";

        var metaEl = el("span", { class: "ad-item-meta", text: meta });
        var titleEl = el("span", {
            class: "ad-item-title" + ((c.title || "").trim() ? "" : " is-empty"), text: titleText
        });
        var subEl = el("span", { class: "ad-item-sub", text: c.city || "", hidden: !(c.city || "").trim() });
        var chipEl = el("span", { class: "ad-chip", text: "Demó", hidden: c.demo !== true });
        var toggle = el("button", {
            class: "ad-item-toggle", type: "button",
            "aria-expanded": open ? "true" : "false", "aria-controls": bodyId,
            "data-focus-id": "concert-toggle-" + idx
        }, metaEl, titleEl, subEl, chipEl);

        function updateHeader() {
            metaEl.textContent = formatConcertDate(c.date) + (c.time ? " · " + c.time : "");
            var tt = (c.title || "").trim();
            titleEl.textContent = tt || "Cím nélküli koncert";
            titleEl.classList.toggle("is-empty", !tt);
            var city = (c.city || "").trim();
            subEl.textContent = c.city || "";
            subEl.hidden = !city;
            chipEl.hidden = c.demo !== true;
        }

        toggle.addEventListener("click", function () {
            state.openConcert = open ? null : c;
            rerenderSection("concert-toggle-" + idx);
        });

        var tools = el("div", { class: "ad-tools" });
        var delBtn = el("button", {
            class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
            "aria-label": "Koncert törlése", "data-focus-id": "concert-del-" + idx
        });
        function showTools() {
            tools.replaceChildren(delBtn);
        }
        function showConfirm() {
            var yes = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                "data-focus-id": "concert-del-yes-" + idx
            });
            var no = el("button", {
                class: "ad-linkbtn", type: "button", text: "Mégse",
                "data-focus-id": "concert-del-no-" + idx
            });
            var wrap = el("span", { class: "ad-confirm" },
                el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no);
            yes.addEventListener("click", function () {
                var arr = state.draft.koncertek.concerts;
                var entries = sortedConcertEntries();
                var pos = -1;
                for (var k = 0; k < entries.length; k++) {
                    if (entries[k].c === c) { pos = k; break; }
                }
                var nextObj = pos !== -1 && entries[pos + 1] ? entries[pos + 1].c : null;
                var at = arr.indexOf(c);
                if (at !== -1) arr.splice(at, 1);
                if (state.openConcert === c) state.openConcert = null;
                markDirty();
                renderSection();
                updateTabStates();
                syncBar();
                var nextIdx = nextObj ? arr.indexOf(nextObj) : -1;
                if (nextIdx === -1 || !focusFocus("concert-toggle-" + nextIdx)) {
                    focusFocus("concert-add");
                }
            });
            no.addEventListener("click", function () {
                showTools();
                focusFocus("concert-del-" + idx);
            });
            tools.replaceChildren(wrap);
            try { no.focus(); } catch (e) { /* ignore */ }
        }
        delBtn.addEventListener("click", showConfirm);
        showTools();

        var row = el("div", { class: "ad-item-row" }, toggle, tools);
        var body = el("div", { class: "ad-item-body", id: bodyId, hidden: !open });
        if (open) body.appendChild(concertForm(c, idx, updateHeader));
        return el("li", { class: "ad-item" }, row, body);
    }

    function concertForm(c, idx, updateHeader) {
        var base = "koncertek." + idx;
        var frag = document.createDocumentFragment();

        frag.appendChild(singleRow("Dátum",
            makeField({
                path: base + ".date", value: c.date || "", type: "date",
                commit: function (v) { c.date = v; }, after: updateHeader,
                spec: { type: "date" }
            })));
        frag.appendChild(singleRow("Idő",
            makeField({
                path: base + ".time", value: c.time || "",
                commit: function (v) { c.time = v; }, after: updateHeader,
                spec: { max: 10, type: "time" },
                maxlength: 5, placeholder: "19:30", inputmode: "numeric"
            })));
        frag.appendChild(bilingualRow({
            label: "Cím",
            huPath: base + ".title", enPath: base + ".title_en",
            huValue: c.title || "", enValue: c.title_en || "",
            commitHu: function (v) { c.title = v; },
            commitEn: function (v) { c.title_en = v; },
            huSpec: { max: 120, required: true }, enSpec: { max: 120 },
            maxlength: 120, after: updateHeader
        }));
        frag.appendChild(bilingualRow({
            label: "Város",
            huPath: base + ".city", enPath: base + ".city_en",
            huValue: c.city || "", enValue: c.city_en || "",
            commitHu: function (v) { c.city = v; },
            commitEn: function (v) { c.city_en = v; },
            huSpec: { max: 300 }, enSpec: { max: 300 },
            maxlength: 300, after: updateHeader
        }));
        frag.appendChild(bilingualRow({
            label: "Helyszín",
            huPath: base + ".place", enPath: base + ".place_en",
            huValue: c.place || "", enValue: c.place_en || "",
            commitHu: function (v) { c.place = v; },
            commitEn: function (v) { c.place_en = v; },
            huSpec: { max: 300 }, enSpec: { max: 300 },
            maxlength: 300
        }));
        frag.appendChild(singleRow("Jegy-URL",
            makeField({
                path: base + ".ticketUrl", value: c.ticketUrl || "", type: "url",
                commit: function (v) { c.ticketUrl = v; },
                spec: { max: 400, type: "url" },
                maxlength: 400, placeholder: "https://", inputmode: "url"
            })));
        frag.appendChild(bilingualRow({
            label: "Közreműködők",
            huPath: base + ".collaborators", enPath: base + ".collaborators_en",
            huValue: c.collaborators || "", enValue: c.collaborators_en || "",
            commitHu: function (v) { c.collaborators = v; },
            commitEn: function (v) { c.collaborators_en = v; },
            huSpec: { max: 300 }, enSpec: { max: 300 },
            maxlength: 300
        }));
        frag.appendChild(bilingualRow({
            label: "Leírás",
            huPath: base + ".text", enPath: base + ".text_en",
            huValue: c.text || "", enValue: c.text_en || "",
            commitHu: function (v) { c.text = v; },
            commitEn: function (v) { c.text_en = v; },
            huSpec: { max: 3000 }, enSpec: { max: 3000 },
            multiline: true, rows: 3
        }));

        // Program al-lista
        var progHost = el("div", { class: "ad-row-control" });
        function rebuildProgramme(focus) {
            var prog = Array.isArray(c.programme) ? c.programme : (c.programme = []);
            var list = el("div", { class: "ad-prog-list" });
            prog.forEach(function (p, j) {
                if (!p || typeof p !== "object") { p = prog[j] = {}; }
                var pb = base + ".programme." + j;
                var fields = el("div", { class: "ad-prog-fields" },
                    makeField({
                        path: pb + ".composer", value: p.composer || "",
                        commit: function (v) { p.composer = v; },
                        spec: { max: 300 }, maxlength: 300,
                        labelText: "Zeneszerző HU"
                    }).node,
                    makeField({
                        path: pb + ".work", value: p.work || "",
                        commit: function (v) { p.work = v; },
                        spec: { max: 300 }, maxlength: 300,
                        labelText: "Mű HU"
                    }).node,
                    makeField({
                        path: pb + ".composer_en", value: p.composer_en || "",
                        commit: function (v) { p.composer_en = v; },
                        spec: { max: 300 }, maxlength: 300,
                        labelText: "Zeneszerző EN"
                    }).node,
                    makeField({
                        path: pb + ".work_en", value: p.work_en || "",
                        commit: function (v) { p.work_en = v; },
                        spec: { max: 300 }, maxlength: 300,
                        labelText: "Mű EN"
                    }).node);
                var rm = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                    "aria-label": "Műsorszám törlése", "data-focus-id": "concert-prog-del-" + j
                });
                rm.addEventListener("click", function () {
                    prog.splice(j, 1);
                    markDirty();
                    rebuildProgramme("concert-prog-add");
                });
                list.appendChild(el("div", { class: "ad-prog-item" }, fields, rm));
            });
            var addProg = el("button", {
                class: "ad-linkbtn", type: "button", text: "+ Mű",
                "data-focus-id": "concert-prog-add"
            });
            addProg.addEventListener("click", function () {
                prog.push({ composer: "", composer_en: "", work: "", work_en: "" });
                markDirty();
                rebuildProgramme("concert-prog-new-" + (prog.length - 1));
            });
            var footer = el("div", { class: "ad-add-inline" }, addProg);
            progHost.replaceChildren(list, footer);
            if (focus === "concert-prog-add") {
                focusFocus("concert-prog-add");
            } else if (focus && focus.indexOf("concert-prog-new-") === 0) {
                var j = Number(focus.slice("concert-prog-new-".length));
                focusPath(base + ".programme." + j + ".composer");
            }
        }
        rebuildProgramme(null);
        frag.appendChild(el("div", { class: "ad-row" },
            el("div", { class: "ad-row-label" }, el("span", { class: "ad-label", text: "Program" })),
            progHost));
        return frag;
    }

    function addConcert() {
        var container = state.draft.koncertek;
        if (!Array.isArray(container.concerts)) container.concerts = [];
        var arr = container.concerts;
        var c = {
            date: todayIso(), time: "", title: "", title_en: "", city: "", city_en: "",
            place: "", place_en: "", ticketUrl: "", collaborators: "", collaborators_en: "",
            text: "", text_en: "", programme: []
        };
        arr.push(c);
        state.openConcert = c;
        markDirty();
        renderSection();
        updateTabStates();
        syncBar();
        focusPath("koncertek." + (arr.length - 1) + ".title");
    }

    // ── 03 Projektek ─────────────────────────────────────────────────────
    function parseMembers(v) {
        return String(v || "").split("\n")
            .map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length > 0; });
    }

    function renderProjektek() {
        var list = state.draft.projektek;
        if (!Array.isArray(list)) { list = state.draft.projektek = []; }
        var nodes = [];
        if (!list.length) {
            nodes.push(el("div", { class: "ad-empty" },
                el("p", { text: "Még nincs projekt. A „+ Új projekt” gombbal vehetsz fel egyet." })));
        }
        var listEl = el("ul", { class: "ad-list" });
        list.forEach(function (p, i) { listEl.appendChild(projectItem(p, i, list.length)); });
        if (list.length) nodes.push(listEl);
        var addBtn = el("button", {
            class: "ad-add", type: "button", text: "+ Új projekt", "data-focus-id": "proj-add"
        });
        addBtn.addEventListener("click", addProject);
        nodes.push(addBtn);
        return nodes;
    }

    function projectItem(p, idx, count) {
        var open = state.openProject === p;
        var uid = ++state.uid;
        var bodyId = "ad-pbody-" + uid;
        var titleText = (p.title || "").trim() || "Cím nélküli projekt";

        var pTitleEl = el("span", {
            class: "ad-item-title" + ((p.title || "").trim() ? "" : " is-empty"), text: titleText
        });
        var pSubEl = el("span", { class: "ad-item-sub", text: p.sub || "", hidden: !(p.sub || "").trim() });
        var toggle = el("button", {
            class: "ad-item-toggle", type: "button",
            "aria-expanded": open ? "true" : "false", "aria-controls": bodyId,
            "data-focus-id": "proj-toggle-" + idx
        },
            el("span", { class: "ad-item-meta", text: pad2(idx + 1) }),
            pTitleEl, pSubEl);
        function updateProjectHeader() {
            var tt = (p.title || "").trim();
            pTitleEl.textContent = tt || "Cím nélküli projekt";
            pTitleEl.classList.toggle("is-empty", !tt);
            var sub = (p.sub || "").trim();
            pSubEl.textContent = p.sub || "";
            pSubEl.hidden = !sub;
        }
        toggle.addEventListener("click", function () {
            state.openProject = open ? null : p;
            rerenderSection("proj-toggle-" + idx);
        });

        var tools = el("div", { class: "ad-tools" });
        var upBtn = el("button", {
            class: "ad-tool", type: "button", text: "↑", "aria-label": "Projekt feljebb",
            "data-focus-id": "proj-up-" + idx
        });
        var downBtn = el("button", {
            class: "ad-tool", type: "button", text: "↓", "aria-label": "Projekt lejjebb",
            "data-focus-id": "proj-down-" + idx
        });
        var delBtn = el("button", {
            class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
            "aria-label": "Projekt törlése", "data-focus-id": "proj-del-" + idx
        });
        if (idx === 0) upBtn.disabled = true;
        if (idx === count - 1) downBtn.disabled = true;
        upBtn.addEventListener("click", function () { moveProject(idx, -1); });
        downBtn.addEventListener("click", function () { moveProject(idx, 1); });
        function showTools() { tools.replaceChildren(upBtn, downBtn, delBtn); }
        delBtn.addEventListener("click", function () {
            var yes = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                "data-focus-id": "proj-del-yes-" + idx
            });
            var no = el("button", {
                class: "ad-linkbtn", type: "button", text: "Mégse",
                "data-focus-id": "proj-del-no-" + idx
            });
            yes.addEventListener("click", function () {
                var arr = state.draft.projektek;
                var at = arr.indexOf(p);
                if (at !== -1) arr.splice(at, 1);
                if (state.openProject === p) state.openProject = null;
                markDirty();
                renderSection();
                updateTabStates();
                syncBar();
                var next = Math.min(at, arr.length - 1);
                if (next < 0 || !focusFocus("proj-toggle-" + next)) focusFocus("proj-add");
            });
            no.addEventListener("click", function () {
                showTools();
                focusFocus("proj-del-" + idx);
            });
            tools.replaceChildren(el("span", { class: "ad-confirm" },
                el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
            try { no.focus(); } catch (e) { /* ignore */ }
        });
        showTools();

        var row = el("div", { class: "ad-item-row" }, toggle, tools);
        var body = el("div", { class: "ad-item-body", id: bodyId, hidden: !open });
        if (open) {
            var base = "projektek." + idx;
            body.appendChild(singleRow("Cím",
                makeField({
                    path: base + ".title", value: p.title || "",
                    commit: function (v) { p.title = v; }, after: updateProjectHeader,
                    spec: { max: 120, required: true }, maxlength: 120
                })));
            body.appendChild(singleRow("Alcím",
                makeField({
                    path: base + ".sub", value: p.sub || "",
                    commit: function (v) { p.sub = v; }, after: updateProjectHeader,
                    spec: { max: 120 }, maxlength: 120,
                    placeholder: "opcionális"
                })));
            body.appendChild(singleRow("Leírás",
                makeField({
                    path: base + ".desc", value: p.desc || "",
                    commit: function (v) { p.desc = v; },
                    spec: { max: 3000 }, multiline: true, rows: 5
                })));
            body.appendChild(singleRow("Közreműködők",
                makeField({
                    path: base + ".members",
                    value: Array.isArray(p.members) ? p.members.join("\n") : "",
                    commit: function (v) { p.members = parseMembers(v); },
                    spec: { type: "members" },
                    multiline: true, rows: Math.max(3, Array.isArray(p.members) ? p.members.length : 3)
                }),
                "Soronként egy közreműködő."));
        }
        return el("li", { class: "ad-item" }, row, body);
    }

    function moveProject(idx, delta) {
        var list = state.draft.projektek;
        if (!Array.isArray(list)) return;
        var j = idx + delta;
        if (j < 0 || j >= list.length) return;
        var tmp = list[idx];
        list[idx] = list[j];
        list[j] = tmp;
        markDirty();
        renderSection();
        updateTabStates();
        syncBar();
        var focusId;
        if (delta === -1) focusId = j === 0 ? "proj-down-" + j : "proj-up-" + j;
        else focusId = j === list.length - 1 ? "proj-up-" + j : "proj-down-" + j;
        focusFocus(focusId);
    }

    function addProject() {
        var list = state.draft.projektek;
        if (!Array.isArray(list)) { list = state.draft.projektek = []; }
        var p = { title: "", sub: "", desc: "", members: [] };
        list.push(p);
        state.openProject = p;
        markDirty();
        renderSection();
        updateTabStates();
        syncBar();
        focusPath("projektek." + (list.length - 1) + ".title");
    }

    // ── 04 Felvételek ────────────────────────────────────────────────────
    // Videó-lista: minden sor egy nyitható/zárt kártya (mint a Koncertek /
    // Projektek): zárt fejlécben sorszám · cím · jobbra a szerszámok (↑ ↓ a
    // szélen letiltva, Törlés inline megerősítéssel). Nyitva: YouTube-link
    // vagy azonosító (a modellbe a kinyert 11 jegyű id kerül), Cím HU, Cím EN.
    function felvetelTitleOf(f) {
        if (!f.title || typeof f.title !== "object") f.title = { hu: "", en: "" };
        if (typeof f.title.hu !== "string") f.title.hu = "";
        if (typeof f.title.en !== "string") f.title.en = "";
        return f.title;
    }

    function renderFelvetelek() {
        var container = state.draft.felvetelek;
        if (!container || typeof container !== "object") container = state.draft.felvetelek = { items: [] };
        if (!Array.isArray(container.items)) container.items = [];
        var list = container.items;
        var nodes = [];
        if (!list.length) {
            nodes.push(el("div", { class: "ad-empty" },
                el("p", { text: "Még nincs felvétel. A „+ Új felvétel” gombbal vehetsz fel egyet." })));
        }
        var listEl = el("ul", { class: "ad-list" });
        list.forEach(function (f, i) { listEl.appendChild(felvetelItem(f, i, list.length)); });
        if (list.length) nodes.push(listEl);
        var addBtn = el("button", {
            class: "ad-add", type: "button", text: "+ Új felvétel", "data-focus-id": "felv-add"
        });
        addBtn.addEventListener("click", addFelvetel);
        nodes.push(addBtn);
        return nodes;
    }

    function felvetelItem(f, idx, count) {
        var open = state.openFelvetel === f;
        var uid = ++state.uid;
        var bodyId = "ad-fbody-" + uid;
        var title = felvetelTitleOf(f);
        var titleText = (title.hu || "").trim() || "Cím nélküli felvétel";

        var titleEl = el("span", {
            class: "ad-item-title" + ((title.hu || "").trim() ? "" : " is-empty"), text: titleText
        });
        var toggle = el("button", {
            class: "ad-item-toggle", type: "button",
            "aria-expanded": open ? "true" : "false", "aria-controls": bodyId,
            "data-focus-id": "felv-toggle-" + idx
        },
            el("span", { class: "ad-item-meta", text: pad2(idx + 1) }),
            titleEl);

        function updateHeader() {
            var tt = (title.hu || "").trim();
            titleEl.textContent = tt || "Cím nélküli felvétel";
            titleEl.classList.toggle("is-empty", !tt);
        }

        toggle.addEventListener("click", function () {
            state.openFelvetel = open ? null : f;
            rerenderSection("felv-toggle-" + idx);
        });

        var tools = el("div", { class: "ad-tools" });
        var upBtn = el("button", {
            class: "ad-tool", type: "button", text: "↑", "aria-label": "Felvétel feljebb",
            "data-focus-id": "felv-up-" + idx
        });
        var downBtn = el("button", {
            class: "ad-tool", type: "button", text: "↓", "aria-label": "Felvétel lejjebb",
            "data-focus-id": "felv-down-" + idx
        });
        var delBtn = el("button", {
            class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
            "aria-label": "Felvétel törlése", "data-focus-id": "felv-del-" + idx
        });
        if (idx === 0) upBtn.disabled = true;
        if (idx === count - 1) downBtn.disabled = true;
        upBtn.addEventListener("click", function () { moveFelvetel(idx, -1); });
        downBtn.addEventListener("click", function () { moveFelvetel(idx, 1); });
        function showTools() { tools.replaceChildren(upBtn, downBtn, delBtn); }
        delBtn.addEventListener("click", function () {
            var yes = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                "data-focus-id": "felv-del-yes-" + idx
            });
            var no = el("button", {
                class: "ad-linkbtn", type: "button", text: "Mégse",
                "data-focus-id": "felv-del-no-" + idx
            });
            yes.addEventListener("click", function () {
                var arr = state.draft.felvetelek.items;
                var at = arr.indexOf(f);
                if (at !== -1) arr.splice(at, 1);
                if (state.openFelvetel === f) state.openFelvetel = null;
                markDirty();
                renderSection();
                updateTabStates();
                syncBar();
                var next = Math.min(at, arr.length - 1);
                if (next < 0 || !focusFocus("felv-toggle-" + next)) focusFocus("felv-add");
            });
            no.addEventListener("click", function () {
                showTools();
                focusFocus("felv-del-" + idx);
            });
            tools.replaceChildren(el("span", { class: "ad-confirm" },
                el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
            try { no.focus(); } catch (e) { /* ignore */ }
        });
        showTools();

        var row = el("div", { class: "ad-item-row" }, toggle, tools);
        var body = el("div", { class: "ad-item-body", id: bodyId, hidden: !open });
        if (open) {
            var base = "felvetelek.items." + idx;
            var rawVideo = videoRaw.has(f) ? videoRaw.get(f) : (f.video || "");
            body.appendChild(singleRow("YouTube link vagy azonosító",
                makeField({
                    path: base + ".video", value: rawVideo,
                    commit: function (v) {
                        videoRaw.set(f, v);
                        f.video = youTubeId(v);
                    },
                    spec: { type: "video", required: true },
                    maxlength: 400, inputmode: "url",
                    placeholder: "https://www.youtube.com/watch?v=… vagy 11 jegyű azonosító"
                }),
                "Teljes YouTube-link (watch, youtu.be, embed) vagy a puszta 11 jegyű azonosító."));
            body.appendChild(bilingualRow({
                label: "Cím",
                huPath: base + ".title.hu", enPath: base + ".title.en",
                huValue: title.hu, enValue: title.en,
                commitHu: function (v) { title.hu = v; },
                commitEn: function (v) { title.en = v; },
                huSpec: { max: 160, required: true }, enSpec: { max: 160 },
                maxlength: 160, after: updateHeader
            }));
        }
        return el("li", { class: "ad-item" }, row, body);
    }

    function moveFelvetel(idx, delta) {
        var list = state.draft.felvetelek && state.draft.felvetelek.items;
        if (!Array.isArray(list)) return;
        var j = idx + delta;
        if (j < 0 || j >= list.length) return;
        var tmp = list[idx];
        list[idx] = list[j];
        list[j] = tmp;
        markDirty();
        renderSection();
        updateTabStates();
        syncBar();
        var focusId;
        if (delta === -1) focusId = j === 0 ? "felv-down-" + j : "felv-up-" + j;
        else focusId = j === list.length - 1 ? "felv-up-" + j : "felv-down-" + j;
        focusFocus(focusId);
    }

    function addFelvetel() {
        var container = state.draft.felvetelek;
        if (!container || typeof container !== "object") container = state.draft.felvetelek = { items: [] };
        if (!Array.isArray(container.items)) container.items = [];
        var f = { video: "", title: { hu: "", en: "" } };
        container.items.push(f);
        state.openFelvetel = f;
        markDirty();
        renderSection();
        updateTabStates();
        syncBar();
        focusPath("felvetelek.items." + (container.items.length - 1) + ".video");
    }

    // ── 06 Elérhetőség ───────────────────────────────────────────────────
    function renderElerhetoseg() {
        var data = state.draft.elerhetoseg;
        return [
            singleRow("E-mail",
                makeField({
                    path: "elerhetoseg.email", value: data.email || "", type: "email",
                    commit: function (v) { data.email = v; },
                    spec: { max: 200, required: true, type: "email" },
                    maxlength: 200, inputmode: "email", placeholder: "nev@example.com"
                })),
            singleRow("Telefon",
                makeField({
                    path: "elerhetoseg.phone", value: data.phone || "", type: "tel",
                    commit: function (v) { data.phone = v; },
                    spec: { max: 60, required: true, type: "phone" },
                    maxlength: 60, inputmode: "tel", placeholder: "+36 30 000 0000"
                })),
            singleRow("Instagram URL",
                makeField({
                    path: "elerhetoseg.instagram", value: data.instagram || "", type: "url",
                    commit: function (v) { data.instagram = v; },
                    spec: { max: 400, type: "url" },
                    maxlength: 400, inputmode: "url", placeholder: "https://www.instagram.com/…"
                })),
            singleRow("Facebook URL",
                makeField({
                    path: "elerhetoseg.facebook", value: data.facebook || "", type: "url",
                    commit: function (v) { data.facebook = v; },
                    spec: { max: 400, type: "url" },
                    maxlength: 400, inputmode: "url", placeholder: "https://www.facebook.com/…"
                }))
        ];
    }

    // ── Közzététel validálása (a modell teljes bejárása) ─────────────────
    function validateModel() {
        var d = state.draft;
        var e;
        e = validateThemeModel(d.theme);
        if (e) return e;
        e = validateValue({ max: 3000, required: true }, d.altalanos.intro.hu);
        if (e) return { section: "altalanos", path: "altalanos.intro.hu", message: e };
        e = validateValue({ max: 3000 }, d.altalanos.intro.en);
        if (e) return { section: "altalanos", path: "altalanos.intro.en", message: e };

        var entries = sortedConcertEntries();
        for (var k = 0; k < entries.length; k++) {
            var c = entries[k].c;
            var i = entries[k].i;
            var base = "koncertek." + i;
            var checks = [
                [base + ".date", { type: "date" }, c.date],
                [base + ".time", { max: 10, type: "time" }, c.time || ""],
                [base + ".title", { max: 120, required: true }, c.title || ""],
                [base + ".title_en", { max: 120 }, c.title_en || ""],
                [base + ".city", { max: 300 }, c.city || ""],
                [base + ".city_en", { max: 300 }, c.city_en || ""],
                [base + ".place", { max: 300 }, c.place || ""],
                [base + ".place_en", { max: 300 }, c.place_en || ""],
                [base + ".ticketUrl", { max: 400, type: "url" }, c.ticketUrl || ""],
                [base + ".collaborators", { max: 300 }, c.collaborators || ""],
                [base + ".collaborators_en", { max: 300 }, c.collaborators_en || ""],
                [base + ".text", { max: 3000 }, c.text || ""],
                [base + ".text_en", { max: 3000 }, c.text_en || ""]
            ];
            for (var q = 0; q < checks.length; q++) {
                var msg = validateValue(checks[q][1], checks[q][2]);
                if (msg) return { section: "koncertek", path: checks[q][0], message: msg };
            }
            var prog = Array.isArray(c.programme) ? c.programme : [];
            for (var j = 0; j < prog.length; j++) {
                var p = prog[j] || {};
                var pb = base + ".programme." + j;
                var pchecks = [
                    [pb + ".composer", { max: 300 }, p.composer || ""],
                    [pb + ".composer_en", { max: 300 }, p.composer_en || ""],
                    [pb + ".work", { max: 300 }, p.work || ""],
                    [pb + ".work_en", { max: 300 }, p.work_en || ""]
                ];
                for (var r = 0; r < pchecks.length; r++) {
                    var pm = validateValue(pchecks[r][1], pchecks[r][2]);
                    if (pm) return { section: "koncertek", path: pchecks[r][0], message: pm };
                }
            }
        }

        var pl = Array.isArray(d.projektek) ? d.projektek : [];
        for (var pi = 0; pi < pl.length; pi++) {
            var proj = pl[pi] || {};
            var baseP = "projektek." + pi;
            var prChecks = [
                [baseP + ".title", { max: 120, required: true }, proj.title || ""],
                [baseP + ".sub", { max: 120 }, proj.sub || ""],
                [baseP + ".desc", { max: 3000 }, proj.desc || ""],
                [baseP + ".members", { type: "members" }, Array.isArray(proj.members) ? proj.members.join("\n") : ""]
            ];
            for (var pq = 0; pq < prChecks.length; pq++) {
                var pmsg = validateValue(prChecks[pq][1], prChecks[pq][2]);
                if (pmsg) return { section: "projektek", path: prChecks[pq][0], message: pmsg };
            }
        }

        var fl = d.felvetelek && Array.isArray(d.felvetelek.items) ? d.felvetelek.items : [];
        for (var fi = 0; fi < fl.length; fi++) {
            var fit = fl[fi] || {};
            var ft = fit.title && typeof fit.title === "object" ? fit.title : {};
            var baseF = "felvetelek.items." + fi;
            var rawVideo = videoRaw.has(fit) ? videoRaw.get(fit) : (fit.video || "");
            var fv = validateValue({ type: "video", required: true }, rawVideo);
            if (fv) return { section: "felvetelek", path: baseF + ".video", message: fv };
            var fhu = validateValue({ max: 160, required: true }, ft.hu || "");
            if (fhu) return { section: "felvetelek", path: baseF + ".title.hu", message: fhu };
            var fen = validateValue({ max: 160 }, ft.en || "");
            if (fen) return { section: "felvetelek", path: baseF + ".title.en", message: fen };
        }

        var c6 = d.elerhetoseg;
        var cChecks = [
            ["elerhetoseg.email", { max: 200, required: true, type: "email" }, c6.email || ""],
            ["elerhetoseg.phone", { max: 60, required: true, type: "phone" }, c6.phone || ""],
            ["elerhetoseg.instagram", { max: 400, type: "url" }, c6.instagram || ""],
            ["elerhetoseg.facebook", { max: 400, type: "url" }, c6.facebook || ""]
        ];
        for (var ci = 0; ci < cChecks.length; ci++) {
            var cmsg = validateValue(cChecks[ci][1], cChecks[ci][2]);
            if (cmsg) return { section: "elerhetoseg", path: cChecks[ci][0], message: cmsg };
        }
        return null;
    }

    function revealPath(path) {
        var m = /^koncertek\.(\d+)\./.exec(path);
        if (m) {
            var arr = state.draft.koncertek.concerts;
            var c = arr[Number(m[1])];
            if (c) state.openConcert = c;
        }
        m = /^projektek\.(\d+)\./.exec(path);
        if (m) {
            var p = state.draft.projektek[Number(m[1])];
            if (p) state.openProject = p;
        }
        m = /^felvetelek\.items\.(\d+)\./.exec(path);
        if (m) {
            var farr = state.draft.felvetelek && state.draft.felvetelek.items;
            var fitem = farr ? farr[Number(m[1])] : null;
            if (fitem) state.openFelvetel = fitem;
        }
    }

    function validateAllForPublish() {
        var err = validateModel();
        if (!err) return true;
        state.touched[err.path] = true;
        if (err.section === "appearance") {
            state.themeError = err;
            refreshAppearance();
            syncBar();
            state.notice = {
                kind: "error",
                text: "A közzététel előtt javítsd a megjelenést: " + err.message,
                retry: false
            };
            renderNotice();
            if (err.path === "theme.font") {
                var card = refs.fontCards && refs.fontCards[state.draft.theme.font];
                if (card) {
                    try { card.focus({ preventScroll: false }); } catch (e2) { card.focus(); }
                }
            } else {
                focusPath(err.path);
            }
            return false;
        }
        revealPath(err.path);
        if (state.active !== err.section) {
            state.active = err.section;
        }
        updateTabStates();
        renderSection();
        syncBar();
        state.notice = { kind: "error", text: "A közzététel előtt javítsd a jelzett mezőt.", retry: false };
        renderNotice();
        focusPath(err.path);
        return false;
    }

    // ── Közzététel ───────────────────────────────────────────────────────
    function publish() {
        if (state.view !== "editor" || state.publishing || !state.dirty) return;
        if (!validateAllForPublish()) return;
        state.publishing = true;
        state.notice = null;
        renderNotice();
        syncBar();
        api("/api/admin/publish", { method: "POST", body: { content: state.draft } })
            .then(function (r) {
                if (state.view !== "editor") return;
                state.publishing = false;
                if (r.status === 401) {
                    state.notice = null;
                    syncBar();
                    state.loginMsg = "A munkamenet lejárt. Jelentkezz be újra.";
                    window.dispatchEvent(new CustomEvent("admin:session", { detail: { ok: false } }));
                    renderLogin();
                    return;
                }
                if (r.ok && r.data && r.data.ok === true) {
                    state.published = new Date();
                    state.server = clone(state.draft);
                    state.serverJson = JSON.stringify(state.server);
                    state.dirty = false;
                    state.notice = null;
                    if (r.data.live === false) {
                        state.draftStored = true;
                        writeStoredDraft(state.draft);
                        state.notice = {
                            kind: "info",
                            text: r.data.notice || "A tartalom a repóba ment, de az oldal még nem frissült."
                        };
                    } else {
                        state.draftStored = false;
                        removeStoredDraft();
                    }
                    renderNotice();
                    syncBar();
                    updateTabStates();
                    return;
                }
                var text;
                if (r.status === 400) {
                    text = "A szerver elutasította a tartalmat: " +
                        ((r.data && r.data.message) || "hibás mező.") +
                        " Javítsd a jelzett mezőt, majd próbáld újra.";
                } else if (r.status === 503) {
                    text = (r.data && r.data.message) ||
                        "A közzétételhez hiányzik egy beállítás. Szólj Andrásnak.";
                } else if (r.status === 502) {
                    text = ((r.data && r.data.message) ||
                        "A közzététel nem sikerült a GitHubon.") +
                        " Ellenőrizd a hálózatot, majd próbáld újra.";
                } else {
                    text = ((r.data && r.data.message) || "A közzététel nem sikerült.") +
                        " Próbáld újra egy kicsit később.";
                }
                state.notice = { kind: "error", text: text, retry: true };
                renderNotice();
                syncBar();
            })
            .catch(function () {
                if (state.view !== "editor") return;
                state.publishing = false;
                state.notice = {
                    kind: "error",
                    text: "Nem érkezett válasz a szervertől. Ellenőrizd a hálózatot, majd próbáld újra.",
                    retry: true
                };
                renderNotice();
                syncBar();
            });
    }

    function discardDraft() {
        state.draft = clone(state.server);
        state.dirty = false;
        state.draftStored = false;
        state.published = null;
        state.notice = null;
        state.themeError = null;
        state.openConcert = null;
        state.openProject = null;
        state.openFelvetel = null;
        state.touched = {};
        videoRaw = new WeakMap();
        removeStoredDraft();
        applyTheme(state.draft.theme);
        renderNotice();
        updateTabStates();
        renderSection();
        refreshAppearance();
        syncBar();
    }

    function doLogout() {
        state.dirty = false; // a piszkozat a localStorage-ban marad; ne kérdezzen a beforeunload
        api("/api/admin/logout", { method: "POST" })
            .catch(function () { /* reload a lényeg */ })
            .then(function () {
                window.dispatchEvent(new CustomEvent("admin:session", { detail: { ok: false } }));
                window.location.reload();
            });
    }

    // ── Betöltés ─────────────────────────────────────────────────────────
    function loadEditor() {
        renderLoading();
        return api("/api/admin/content").then(function (r) {
            if (r.status === 401) {
                state.loginMsg = "A munkamenet lejárt. Jelentkezz be újra.";
                renderLogin();
                return;
            }
            if (!r.ok || !r.data || !r.data.altalanos || !Array.isArray(r.data.projektek) ||
                !r.data.koncertek || !Array.isArray(r.data.koncertek.concerts)) {
                renderEditorError();
                return;
            }
            var server = normalizeDraft(clone(r.data));
            // csak az ismert szekciók kerülnek a szerkesztőbe
            var picked = {};
            ["altalanos", "projektek", "elerhetoseg", "felvetelek", "eletrajz", "koncertek", "theme"]
                .forEach(function (key) { if (server[key] !== undefined) picked[key] = server[key]; });
            server = normalizeDraft(picked);
            state.server = server;
            state.serverJson = JSON.stringify(server);
            var stored = readStoredDraft();
            if (stored && JSON.stringify(stored) !== state.serverJson) {
                state.draft = normalizeDraft(clone(stored));
                state.dirty = true;
                state.draftStored = false;
            } else {
                state.draft = clone(server);
                state.dirty = false;
                state.draftStored = false;
                if (stored) removeStoredDraft();
            }
            state.openConcert = null;
            state.openProject = null;
            state.openFelvetel = null;
            videoRaw = new WeakMap();
            state.published = null;
            state.loginMsg = "";
            state.loginBlocked = "";
            buildEditor();
            persistDraft();
        }).catch(function () {
            renderEditorError();
        });
    }

    function start() {
        renderLoading();
        api("/api/admin/session").then(function (r) {
            if (r.ok && r.data && r.data.ok === true) return loadEditor();
            state.loginBlocked = "";
            renderLogin();
        }).catch(function () {
            state.loginBlocked = "";
            renderLogin();
        });
    }

    window.addEventListener("site:lang", function () {
        if (state.view === "editor") syncBar();
    });

    window.addEventListener("beforeunload", function (event) {
        if (state.view === "editor" && state.dirty) {
            event.preventDefault();
            event.returnValue = "";
            return "";
        }
    });

    var resizeTimer = 0;
    window.addEventListener("resize", function () {
        if (state.view !== "editor" || !refs.editor) return;
        if (resizeTimer) window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(function () {
            resizeTimer = 0;
            autosizeAll(refs.editor);
        }, 80);
    });

    start();
})();
