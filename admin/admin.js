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
        selectedConcert: null,
        concertFilter: "all",
        concertQuery: "",
        concertDetailOpen: false,
        openProject: null,
        selectedProject: null,
        projectDetailOpen: false,
        selectedFelvetel: null,
        felvetelDetailOpen: false,
        selectedEletrajz: null,
        eletrajzDetailOpen: false,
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

    // A videó-mező nyers beírása (lehet teljes link vagy típusos érték): az
    // input ezt mutatja, a modellbe (item.video) mindig a normalizált, típusos
    // alak kerül. WeakMap: nem szivárog a piszkozat JSON-jába (csak video +
    // title kulcsok).
    var videoRaw = new WeakMap();

    var YT_EMBED_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    var EMBED_ALLOW = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    var VIDEO_FILE_RE = /^https?:\/\/\S+\.(?:mp4|webm|m4v)(?:[?#]\S*)?$/i;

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

    function vimeoInfo(id, hash) {
        var h = hash ? String(hash).toLowerCase() : "";
        return {
            provider: "vimeo", label: "Vimeo", kind: "iframe",
            id: id + (h ? " · h=" + h : ""),
            video: "vimeo:" + id + (h ? "?h=" + h : ""),
            embed: "https://player.vimeo.com/video/" + id + (h ? "?h=" + h : "")
        };
    }
    function dailymotionInfo(id) {
        return {
            provider: "dailymotion", label: "Dailymotion", kind: "iframe",
            id: id,
            video: "dailymotion:" + id,
            embed: "https://www.dailymotion.com/embed/video/" + id
        };
    }
    function fileInfo(url) {
        return {
            provider: "file", label: "Videó fájl", kind: "video",
            id: url,
            video: "file:" + url,
            embed: url
        };
    }

    // Videó-link felismerése. Elfogadott: YouTube (watch / youtu.be / shorts /
    // live / embed / puszta id), Vimeo (vimeo.com/<id>, /channels/…/<id>,
    // player.vimeo.com/video/<id>, privát hash `?h=` vagy `/<id>/<hash>`),
    // Dailymotion (dailymotion.com/video/<id>, dai.ly/<id>), közvetlen videó
    // fájl (.mp4/.webm/.m4v), valamint a már normalizált típusos alakok
    // (vimeo:<id>[?h=…], dailymotion:<id>, file:<url>). Visszaad: descriptor
    // vagy null.
    function parseVideo(raw) {
        var s = String(raw == null ? "" : raw).trim();
        if (!s) return null;
        var yt = youTubeId(s);
        if (yt) {
            return {
                provider: "youtube", label: "YouTube", kind: "iframe",
                id: yt, video: yt,
                embed: "https://www.youtube-nocookie.com/embed/" + yt
            };
        }
        var m = /^vimeo:(\d+)(?:\?h=([0-9a-fA-F]+))?$/.exec(s);
        if (m) return vimeoInfo(m[1], m[2]);
        var host = s.replace(/^https?:\/\//i, "");
        if (/(^|\/\/|\.)vimeo\.com\//i.test(host) || /^(?:www\.)?vimeo\.com\//i.test(host)) {
            if (!/^https?:\/\//i.test(s)) host = "https://" + host;
            var bare = host.replace(/^https?:\/\//i, "");
            var vhost = bare.split("/")[0].toLowerCase();
            if (/(^|\.)vimeo\.com$/.test(vhost)) {
                var rest = bare.slice(vhost.length);
                var query = "";
                var qi = rest.indexOf("?");
                if (qi !== -1) { query = rest.slice(qi + 1); rest = rest.slice(0, qi); }
                var segs = rest.split("/").filter(function (x) { return x.length > 0; });
                var vid = "", vhash = "";
                for (var i = 0; i < segs.length; i++) {
                    if (/^\d+$/.test(segs[i])) {
                        vid = segs[i];
                        if (segs[i + 1] && /^[0-9a-fA-F]+$/.test(segs[i + 1])) vhash = segs[i + 1];
                        break;
                    }
                }
                if (!vid) return null;
                if (!vhash) {
                    var hq = /(?:^|&)h=([0-9a-fA-F]+)/.exec(query);
                    if (hq) vhash = hq[1];
                }
                return vimeoInfo(vid, vhash);
            }
        }
        m = /^dailymotion:([A-Za-z0-9]+)$/.exec(s);
        if (m) return dailymotionInfo(m[1]);
        if (/(^|\/\/|\.)(dailymotion\.com|dai\.ly)\//i.test(host)) {
            var dmUrl = /^https?:\/\//i.test(s) ? s : "https://" + s;
            var dm = /(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([A-Za-z0-9]+)/i.exec(dmUrl);
            if (dm) return dailymotionInfo(dm[1]);
        }
        m = /^file:(https?:\/\/\S+)$/i.exec(s);
        if (m) return fileInfo(m[1]);
        if (VIDEO_FILE_RE.test(s)) return fileInfo(s);
        return null;
    }
    function videoLabelOf(video) {
        var info = parseVideo(video || "");
        return info ? info.label : "";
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
            var lines = v.split(/[·\n]/).map(function (s) { return s.trim(); })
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
            if (!parseVideo(v)) {
                return "Nem ismer fel a linket — YouTube, Vimeo, Dailymotion vagy közvetlen .mp4/.webm URL kell.";
            }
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
        if (spec.type === "photo" && v.trim() !== "") {
            if (!/^\/(?!\/)(?!.*\.\.)\S*$/.test(v.trim()) && !/^https?:\/\/\S+$/i.test(v.trim())) {
                return "Érvénytelen képútvonal (/… vagy https://… szükséges).";
            }
        }
        if (spec.type === "focus") {
            var fm = /^(\d{1,3})% (\d{1,3})%$/.exec(v.trim());
            if (!fm) return "Érvénytelen fókuszpont (pl. 50% 20%).";
            if (Number(fm[1]) > 100 || Number(fm[2]) > 100) {
                return "A fókuszpont 0–100% között lehet.";
            }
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
        var attrs = { id: id, "data-path": o.path, "data-focus-id": id, class: o.multiline ? "ad-area" : "ad-input" };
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

    // Kétnyelvű pár: bal HU, jobb EN, apró HU/EN címke a mezők fölött, az EN
    // placeholder-e „EN — hiányzik”; ha a HU ki van töltve és az EN üres, a sor
    // jobb felső sarkában accent „EN hiányzik” badge + „HU → EN” másoló gomb
    // (meglévő EN szövegnél előbb inline „Felülírja?” Igen/Mégse).
    function biPair(o) {
        var badge = el("span", { class: "ad-missing", hidden: true, text: "EN hiányzik" });
        var actions = el("span", { class: "ad-bi-actions" });
        var huRef = null, enRef = null;
        var key = slug(o.enPath);
        var copyId = "concert-huen-" + key;
        var copyBtn = el("button", {
            class: "ad-minibtn", type: "button", text: "HU → EN",
            "aria-label": "A magyar szöveg átemelése az angol mezőbe",
            "data-focus-id": copyId
        });
        function showActions() { actions.replaceChildren(badge, copyBtn); }
        function syncBadge() {
            var hu = huRef ? huRef.value : "";
            var en = enRef ? enRef.value : "";
            badge.hidden = !(hu.trim().length > 0 && en.trim().length === 0);
        }
        function updateBadge() {
            syncBadge();
            if (o.after) o.after();
        }
        var srLabel = o.srLabel || o.label;
        var hu = makeField({
            path: o.huPath, value: o.huValue, commit: o.commitHu, spec: o.huSpec,
            multiline: o.multiline, rows: o.rows, type: o.type,
            maxlength: o.maxlength, placeholder: o.placeholder,
            labelText: "HU", srPrefix: srLabel, after: updateBadge
        });
        var en = makeField({
            path: o.enPath, value: o.enValue, commit: o.commitEn, spec: o.enSpec,
            multiline: o.multiline, rows: o.rows, type: o.type,
            maxlength: o.maxlength, placeholder: o.placeholder || "EN — hiányzik",
            labelText: "EN", srPrefix: srLabel, after: updateBadge
        });
        huRef = hu.input;
        enRef = en.input;
        function doCopy() {
            enRef.value = huRef.value;
            enRef.dispatchEvent(new Event("input", { bubbles: true }));
        }
        copyBtn.addEventListener("click", function () {
            if (enRef.value.trim().length > 0) {
                var yes = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                    "data-focus-id": "concert-huen-yes-" + key
                });
                var no = el("button", {
                    class: "ad-linkbtn", type: "button", text: "Mégse",
                    "data-focus-id": "concert-huen-no-" + key
                });
                yes.addEventListener("click", function () {
                    showActions(); doCopy(); focusFocus(copyId);
                });
                no.addEventListener("click", function () {
                    showActions(); focusFocus(copyId);
                });
                actions.replaceChildren(el("span", { class: "ad-confirm" },
                    el("span", { class: "ad-confirm-text", text: "Felülírja?" }), yes, no));
                try { no.focus(); } catch (e) { /* ignore */ }
                return;
            }
            doCopy();
            focusFocus(copyId);
        });
        showActions();
        syncBadge();
        var node = el("div", { class: "ad-bi" },
            el("div", { class: "ad-bi-head" },
                o.label ? el("span", { class: "ad-label", text: o.label }) : null,
                actions),
            el("div", { class: "ad-pair" }, hu.node, en.node));
        return { node: node, hu: hu, en: en, refresh: updateBadge };
    }

    function bilingualRow(o) {
        var pair = biPair({
            label: null, srLabel: o.label,
            huPath: o.huPath, enPath: o.enPath,
            huValue: o.huValue, enValue: o.enValue,
            commitHu: o.commitHu, commitEn: o.commitEn,
            huSpec: o.huSpec, enSpec: o.enSpec,
            multiline: o.multiline, rows: o.rows, type: o.type,
            maxlength: o.maxlength, placeholder: o.placeholder,
            after: o.after
        });
        return el("div", { class: "ad-row ad-row-bi" },
            el("div", { class: "ad-row-label" },
                el("span", { class: "ad-label", text: o.label })),
            el("div", { class: "ad-row-control" }, pair.node));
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
        c.projektek = c.projektek.map(function (p) {
            var item = p && typeof p === "object" ? p : {};
            return {
                title: typeof item.title === "string" ? item.title : "",
                sub: typeof item.sub === "string" ? item.sub : "",
                desc: typeof item.desc === "string" ? item.desc : "",
                members: Array.isArray(item.members)
                    ? item.members.filter(function (m) { return typeof m === "string" && m.length; })
                    : [],
                title_en: typeof item.title_en === "string" ? item.title_en : "",
                sub_en: typeof item.sub_en === "string" ? item.sub_en : "",
                desc_en: typeof item.desc_en === "string" ? item.desc_en : "",
                members_en: Array.isArray(item.members_en)
                    ? item.members_en.filter(function (m) { return typeof m === "string" && m.length; })
                    : [],
                photo: typeof item.photo === "string" ? item.photo : "",
                photoFocus: typeof item.photoFocus === "string" &&
                    /^\d{1,3}% \d{1,3}%$/.test(item.photoFocus.trim())
                    ? item.photoFocus.trim()
                    : "50% 20%"
            };
        });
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
        if (!c.eletrajz || typeof c.eletrajz !== "object") c.eletrajz = { sections: [] };
        // Régi {items:[]} alak → {sections:[]} (migráció); minden szekció/mező
        // normalizálva (title/text/list, item {label,hu,en}).
        c.eletrajz = normalizeEletrajz(c.eletrajz);
        // A téma (betű + 6 szín) a piszkozat része; hiányában alapértelmezett.
        c.theme = normalizeTheme(c.theme);
        return c;
    }

    // ── Életrajz-modell (szekciók) ───────────────────────────────────────
    function normalizeEletrajzSection(s) {
        var sec = s && typeof s === "object" ? s : {};
        var t = sec.title && typeof sec.title === "object" ? sec.title : {};
        var tx = sec.text && typeof sec.text === "object" ? sec.text : {};
        var l = sec.list && typeof sec.list === "object" ? sec.list : {};
        var lt = l.title && typeof l.title === "object" ? l.title : {};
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
                    it = it && typeof it === "object" ? it : {};
                    return {
                        label: typeof it.label === "string" ? it.label : "",
                        hu: typeof it.hu === "string" ? it.hu : "",
                        en: typeof it.en === "string" ? it.en : ""
                    };
                })
            }
        };
    }
    function normalizeEletrajz(value) {
        var e = value && typeof value === "object" ? value : {};
        var sections = Array.isArray(e.sections) ? e.sections : [];
        return { sections: sections.map(normalizeEletrajzSection) };
    }
    function eletrajzPairsOf(sec) {
        var out = [];
        var t = sec && sec.title && typeof sec.title === "object" ? sec.title : {};
        out.push({ label: "Cím", hu: t.hu, en: t.en });
        var tx = sec && sec.text && typeof sec.text === "object" ? sec.text : {};
        out.push({ label: "Szöveg", hu: tx.hu, en: tx.en });
        var l = sec && sec.list && typeof sec.list === "object" ? sec.list : {};
        var lt = l.title && typeof l.title === "object" ? l.title : {};
        out.push({ label: "Listacím", hu: lt.hu, en: lt.en });
        var items = Array.isArray(l.items) ? l.items : [];
        items.forEach(function (it, j) {
            it = it && typeof it === "object" ? it : {};
            out.push({ label: "Elem " + (j + 1), hu: it.hu, en: it.en });
        });
        return out;
    }
    function eletrajzStats() {
        var list = state.draft && state.draft.eletrajz && Array.isArray(state.draft.eletrajz.sections)
            ? state.draft.eletrajz.sections : [];
        var total = 0, done = 0, missing = [];
        list.forEach(function (s, i) {
            eletrajzPairsOf(s).forEach(function (p) {
                var hu = typeof p.hu === "string" ? p.hu.trim() : "";
                var en = typeof p.en === "string" ? p.en.trim() : "";
                if (!hu) return;
                total++;
                if (en) done++;
                else missing.push(pad2(i + 1) + " " + p.label + " EN");
            });
        });
        return { total: total, done: done, missing: missing };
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
            var pmiss = 0;
            pl.forEach(function (pr) {
                if (!pr || typeof pr !== "object") return;
                projectTranslationPairs(pr).forEach(function (pair) {
                    pmiss += missingPair(pair.hu, pair.en);
                });
            });
            var ptext = pl.length + " projekt";
            if (pmiss) ptext += " · " + pmiss + " hiányos fordítás";
            return { text: ptext, warn: pmiss > 0 };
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
            var el2 = d.eletrajz && Array.isArray(d.eletrajz.sections) ? d.eletrajz.sections : [];
            var est = eletrajzStats();
            var etext = el2.length ? el2.length + " szekció" : "Üres";
            if (est.missing.length) etext += " · " + est.missing.length + " hiányos fordítás";
            return { text: etext, warn: est.missing.length > 0 };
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
        else if (state.active === "eletrajz") nodes = renderEletrajz();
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

    function foldText(s) {
        return String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }
    function concertHasDate(c) {
        return /^\d{4}-\d{2}-\d{2}$/.test(c && typeof c.date === "string" ? c.date : "");
    }
    function concertYear(c) {
        var d = c && typeof c.date === "string" ? c.date : "";
        return /^\d{4}/.test(d) ? d.slice(0, 4) : "—";
    }
    function concertSearchBlob(c) {
        var parts = [c.title, c.title_en, c.city, c.city_en, c.place, c.place_en];
        if (Array.isArray(c.programme)) {
            c.programme.forEach(function (p) {
                if (p && typeof p === "object") parts.push(p.composer, p.composer_en, p.work, p.work_en);
            });
        }
        return foldText(parts.map(function (v) { return typeof v === "string" ? v : ""; }).join(" "));
    }
    // Szűrt + rendezett koncert-bejegyzések. A „Mind” év szerint csoportosítva
    // (év lefelé), a „Közelgő” növekvő, a „Korábbi” csökkenő dátum szerint.
    function filteredConcertEntries() {
        var arr = state.draft.koncertek && Array.isArray(state.draft.koncertek.concerts)
            ? state.draft.koncertek.concerts : [];
        var q = foldText(state.concertQuery || "").trim();
        var tokens = q ? q.split(/\s+/) : [];
        var today = todayIso();
        var filter = state.concertFilter || "all";
        var entries = [];
        arr.forEach(function (c, i) {
            if (!c || typeof c !== "object") return;
            if (tokens.length) {
                var hay = concertSearchBlob(c);
                for (var t = 0; t < tokens.length; t++) {
                    if (hay.indexOf(tokens[t]) === -1) return;
                }
            }
            entries.push({ c: c, i: i });
        });
        function dateOf(e) { return typeof e.c.date === "string" ? e.c.date : ""; }
        if (filter === "upcoming") {
            entries = entries.filter(function (e) { return concertHasDate(e.c) && dateOf(e) >= today; });
            entries.sort(function (a, b) {
                var da = dateOf(a), db = dateOf(b);
                if (da !== db) return da < db ? -1 : 1;
                return a.i - b.i;
            });
        } else if (filter === "past") {
            entries = entries.filter(function (e) { return concertHasDate(e.c) && dateOf(e) < today; });
            entries.sort(function (a, b) {
                var da = dateOf(a), db = dateOf(b);
                if (da !== db) return da < db ? 1 : -1;
                return b.i - a.i;
            });
        } else {
            entries.sort(function (a, b) {
                var da = dateOf(a), db = dateOf(b);
                if ((da === "") !== (db === "")) return da === "" ? 1 : -1;
                if (da !== db) return da < db ? -1 : 1;
                return a.i - b.i;
            });
        }
        return entries;
    }
    function groupedConcertEntries(entries) {
        var groups = [];
        entries.forEach(function (e) {
            var y = concertYear(e.c);
            if (!groups.length || groups[groups.length - 1].year !== y) {
                groups.push({ year: y, items: [] });
            }
            groups[groups.length - 1].items.push(e);
        });
        if ((state.concertFilter || "all") === "all") {
            groups.sort(function (a, b) {
                if (a.year === b.year) return 0;
                if (a.year === "—") return 1;
                if (b.year === "—") return -1;
                return a.year < b.year ? 1 : -1;
            });
        }
        return groups;
    }
    function translationPairs(c) {
        var pairs = [
            { label: "Cím EN", hu: c.title, en: c.title_en },
            { label: "Város EN", hu: c.city, en: c.city_en },
            { label: "Helyszín EN", hu: c.place, en: c.place_en },
            { label: "Közreműködők EN", hu: c.collaborators, en: c.collaborators_en },
            { label: "Leírás EN", hu: c.text, en: c.text_en }
        ];
        var prog = Array.isArray(c.programme) ? c.programme : [];
        prog.forEach(function (p, j) {
            if (!p || typeof p !== "object") return;
            pairs.push({ label: (j + 1) + ". mű — Zeneszerző EN", hu: p.composer, en: p.composer_en });
            pairs.push({ label: (j + 1) + ". mű — Mű EN", hu: p.work, en: p.work_en });
        });
        return pairs;
    }
    function translationStats(c) {
        var total = 0, done = 0, missing = [];
        translationPairs(c).forEach(function (p) {
            var hu = typeof p.hu === "string" ? p.hu.trim() : "";
            var en = typeof p.en === "string" ? p.en.trim() : "";
            if (!hu) return;
            total++;
            if (en) done++;
            else missing.push(p.label);
        });
        return { total: total, done: done, missing: missing };
    }
    function isNarrow() {
        try { return window.matchMedia("(max-width: 960px)").matches; }
        catch (e) { return window.innerWidth <= 960; }
    }

    function renderKoncertek() {
        var container = state.draft.koncertek;
        if (!Array.isArray(container.concerts)) container.concerts = [];
        if (state.selectedConcert && container.concerts.indexOf(state.selectedConcert) === -1) {
            state.selectedConcert = null;
            state.concertDetailOpen = false;
        }

        var root = el("div", { class: "ad-conc" });
        var listCol = el("div", { class: "ad-conc-list-col" });
        var detailCol = el("div", { class: "ad-conc-detail" });
        var rowUpdaters = [];

        var searchInput = el("input", {
            class: "ad-input ad-conc-search", type: "search",
            placeholder: "Keresés cím, város, helyszín, mű…",
            "aria-label": "Keresés a koncertek között",
            "data-focus-id": "concert-search", spellcheck: "false", autocomplete: "off"
        });
        searchInput.value = state.concertQuery || "";
        var segBtns = {};
        var seg = el("div", { class: "ad-seg", role: "group", "aria-label": "Koncertek szűrése" });
        [["upcoming", "Közelgő"], ["past", "Korábbi"], ["all", "Mind"]].forEach(function (f) {
            var b = el("button", {
                class: "ad-seg-btn", type: "button", text: f[1],
                "data-filter": f[0], "data-focus-id": "concert-filter-" + f[0]
            });
            b.addEventListener("click", function () {
                if ((state.concertFilter || "all") === f[0]) return;
                state.concertFilter = f[0];
                syncSeg();
                renderList();
            });
            segBtns[f[0]] = b;
            seg.appendChild(b);
        });
        function syncSeg() {
            var cur = state.concertFilter || "all";
            Object.keys(segBtns).forEach(function (k) {
                segBtns[k].setAttribute("aria-pressed", cur === k ? "true" : "false");
            });
        }
        searchInput.addEventListener("input", function () {
            state.concertQuery = searchInput.value;
            renderList();
        });
        var addBtn = el("button", {
            class: "ad-add ad-conc-add", type: "button", text: "+ Új koncert",
            "data-focus-id": "concert-add"
        });
        addBtn.addEventListener("click", addConcert);
        var listHost = el("div", { class: "ad-conc-list" });
        listCol.appendChild(el("div", { class: "ad-conc-tools" }, addBtn,
            el("div", { class: "ad-conc-searchwrap" }, searchInput), seg));
        listCol.appendChild(listHost);
        root.appendChild(listCol);
        root.appendChild(detailCol);
        syncSeg();

        function syncMode() {
            root.classList.toggle("is-mobile-detail",
                !!(state.concertDetailOpen && state.selectedConcert));
        }

        function renderList() {
            var entries = filteredConcertEntries();
            rowUpdaters = [];
            listHost.replaceChildren();
            if (!entries.length) {
                listHost.appendChild(el("div", { class: "ad-empty ad-conc-empty" },
                    el("p", { text: container.concerts.length
                        ? "Nincs a keresésnek vagy a szűrőnek megfelelő koncert."
                        : "Még nincs koncert. Az „+ Új koncert” gombbal vehetsz fel egyet." })));
                return;
            }
            groupedConcertEntries(entries).forEach(function (g) {
                listHost.appendChild(el("h2", { class: "ad-year" },
                    el("span", { class: "ad-year-num", text: g.year }),
                    el("span", { class: "ad-year-count", text: g.items.length + " koncert" })));
                var ul = el("ul", { class: "ad-conc-ul" });
                g.items.forEach(function (e) { ul.appendChild(concertRow(e.c, e.i)); });
                listHost.appendChild(ul);
            });
        }

        function concertRow(c, idx) {
            var selected = state.selectedConcert === c;
            var meta = el("span", { class: "ad-conc-row-meta" });
            var title = el("span", { class: "ad-conc-row-title" });
            var sub = el("span", { class: "ad-conc-row-sub" });
            var chip = el("span", { class: "ad-chip", text: "Demó", hidden: true });
            var btn = el("button", {
                class: "ad-conc-row", type: "button",
                "data-focus-id": "concert-row-" + idx,
                "aria-current": selected ? "true" : null
            }, meta, title, sub, chip);
            function update() {
                meta.textContent = formatConcertDate(c.date) + ((c.time || "").trim() ? " · " + c.time.trim() : "");
                var t = (c.title || "").trim();
                title.textContent = t || "Cím nélküli koncert";
                title.classList.toggle("is-empty", !t);
                var city = (c.city || "").trim();
                sub.textContent = c.city || "";
                sub.hidden = !city;
                chip.hidden = c.demo !== true;
            }
            update();
            rowUpdaters.push(update);
            btn.addEventListener("click", function () { selectConcert(c); });
            return el("li", { class: "ad-conc-li" }, btn);
        }

        function selectConcert(c) {
            state.selectedConcert = c;
            state.concertDetailOpen = true;
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="concert-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8;
                if (top > 0) window.scrollTo(0, top);
            } else {
                focusFocus("concert-row-" + container.concerts.indexOf(c));
            }
        }

        function deleteConcert(c) {
            var arr = state.draft.koncertek.concerts;
            var entries = filteredConcertEntries();
            var pos = -1;
            for (var k = 0; k < entries.length; k++) {
                if (entries[k].c === c) { pos = k; break; }
            }
            var neighbor = null;
            if (pos !== -1) {
                neighbor = entries[pos + 1] ? entries[pos + 1].c
                    : (entries[pos - 1] ? entries[pos - 1].c : null);
            }
            var at = arr.indexOf(c);
            if (at !== -1) arr.splice(at, 1);
            state.selectedConcert = neighbor && arr.indexOf(neighbor) !== -1 ? neighbor : null;
            if (!state.selectedConcert) state.concertDetailOpen = false;
            markDirty();
            renderList();
            renderDetail();
            syncMode();
            updateTabStates();
            syncBar();
            if (state.selectedConcert) {
                if (state.concertDetailOpen && isNarrow()) {
                    var back2 = detailCol.querySelector('[data-focus-id="concert-back"]');
                    if (back2) { try { back2.focus({ preventScroll: true }); } catch (e3) { back2.focus(); } }
                } else {
                    focusFocus("concert-row-" + arr.indexOf(state.selectedConcert));
                }
            } else {
                focusFocus("concert-add");
            }
        }

        function renderDetail() {
            detailCol.replaceChildren();
            var arr = state.draft.koncertek.concerts;
            var c = state.selectedConcert;
            if (!c || arr.indexOf(c) === -1) {
                state.selectedConcert = null;
                detailCol.appendChild(el("div", { class: "ad-conc-placeholder" },
                    el("p", { text: "Válassz koncertet a listából." })));
                return;
            }
            detailCol.appendChild(concertEditor(c, arr.indexOf(c)));
        }

        function concertEditor(c, idx) {
            var base = "koncertek." + idx;
            var wrap = el("div", { class: "ad-conc-editor" });

            var backBtn = el("button", {
                class: "ad-linkbtn ad-conc-back", type: "button",
                text: "← Vissza a listához", "data-focus-id": "concert-back"
            });
            backBtn.addEventListener("click", function () {
                state.concertDetailOpen = false;
                syncMode();
                var i2 = state.draft.koncertek.concerts.indexOf(c);
                if (i2 !== -1 && !focusFocus("concert-row-" + i2)) {
                    window.setTimeout(function () { focusFocus("concert-row-" + i2); }, 0);
                }
            });
            wrap.appendChild(backBtn);

            var headTitle = el("h2", { class: "ad-conc-head-title" });
            var chip = el("span", { class: "ad-chip", text: "Demó", hidden: true });
            var tools = el("div", { class: "ad-conc-head-tools" });
            var delBtn = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                "aria-label": "Koncert törlése", "data-focus-id": "concert-del"
            });
            function showDel() { tools.replaceChildren(delBtn); }
            delBtn.addEventListener("click", function () {
                var yes = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                    "data-focus-id": "concert-del-yes"
                });
                var no = el("button", {
                    class: "ad-linkbtn", type: "button", text: "Mégse",
                    "data-focus-id": "concert-del-no"
                });
                yes.addEventListener("click", function () { deleteConcert(c); });
                no.addEventListener("click", function () { showDel(); focusFocus("concert-del"); });
                tools.replaceChildren(el("span", { class: "ad-confirm" },
                    el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
                try { no.focus(); } catch (e) { /* ignore */ }
            });
            showDel();

            var trSummary = el("p", { class: "ad-tr-summary" });
            var trMissing = el("p", { class: "ad-tr-missing", hidden: true });

            function refreshHead() {
                var parts = [formatConcertDate(c.date)];
                if ((c.time || "").trim()) parts.push(c.time.trim());
                parts.push((c.title || "").trim() || "Cím nélküli koncert");
                headTitle.textContent = parts.join(" · ");
                chip.hidden = c.demo !== true;
            }
            function refreshSummary() {
                var st = translationStats(c);
                trSummary.textContent = "Fordítás: " + st.done + " / " + st.total + " mező kész";
                if (st.missing.length) {
                    trMissing.textContent = "Hiányzik: " + st.missing.join(", ");
                    trMissing.hidden = false;
                } else {
                    trMissing.textContent = "";
                    trMissing.hidden = true;
                }
            }
            function notifyChange() {
                refreshHead();
                refreshSummary();
                rowUpdaters.forEach(function (fn) { fn(); });
            }
            refreshHead();
            refreshSummary();

            wrap.appendChild(el("div", { class: "ad-conc-head" },
                el("div", { class: "ad-conc-head-main" }, headTitle, chip),
                tools));
            wrap.appendChild(el("div", { class: "ad-tr" }, trSummary, trMissing));

            function secBlock(title) {
                return el("section", { class: "ad-sec" },
                    el("h3", { class: "ad-sec-title", text: title }));
            }

            // 1. Alap
            var secBase = secBlock("Alap");
            var dateField = makeField({
                path: base + ".date", value: c.date || "", type: "date",
                commit: function (v) { c.date = v; }, after: notifyChange,
                spec: { type: "date" }, labelText: "Dátum"
            });
            var timeField = makeField({
                path: base + ".time", value: c.time || "",
                commit: function (v) { c.time = v; }, after: notifyChange,
                spec: { max: 10, type: "time" },
                maxlength: 5, placeholder: "19:30", inputmode: "numeric",
                labelText: "Idő"
            });
            secBase.appendChild(el("div", { class: "ad-cgrid2" }, dateField.node, timeField.node));
            secBase.appendChild(biPair({
                label: "Cím",
                huPath: base + ".title", enPath: base + ".title_en",
                huValue: c.title || "", enValue: c.title_en || "",
                commitHu: function (v) { c.title = v; },
                commitEn: function (v) { c.title_en = v; },
                huSpec: { max: 120, required: true }, enSpec: { max: 120 },
                maxlength: 120, after: notifyChange
            }).node);
            secBase.appendChild(biPair({
                label: "Város",
                huPath: base + ".city", enPath: base + ".city_en",
                huValue: c.city || "", enValue: c.city_en || "",
                commitHu: function (v) { c.city = v; },
                commitEn: function (v) { c.city_en = v; },
                huSpec: { max: 300 }, enSpec: { max: 300 },
                maxlength: 300, after: notifyChange
            }).node);
            secBase.appendChild(biPair({
                label: "Helyszín",
                huPath: base + ".place", enPath: base + ".place_en",
                huValue: c.place || "", enValue: c.place_en || "",
                commitHu: function (v) { c.place = v; },
                commitEn: function (v) { c.place_en = v; },
                huSpec: { max: 300 }, enSpec: { max: 300 },
                maxlength: 300, after: notifyChange
            }).node);
            var ticketField = makeField({
                path: base + ".ticketUrl", value: c.ticketUrl || "", type: "url",
                commit: function (v) { c.ticketUrl = v; },
                spec: { max: 400, type: "url" },
                maxlength: 400, placeholder: "https://", inputmode: "url",
                labelText: "Jegy-URL"
            });
            secBase.appendChild(ticketField.node);
            wrap.appendChild(secBase);

            // 2. Program
            var secProg = secBlock("Program");
            var progHost = el("div", { class: "ad-cprog" });
            secProg.appendChild(progHost);
            wrap.appendChild(secProg);
            function rebuildProgramme(focus) {
                var prog = Array.isArray(c.programme) ? c.programme : (c.programme = []);
                var list = el("div", { class: "ad-cprog-list" });
                prog.forEach(function (p, j) {
                    if (!p || typeof p !== "object") { p = prog[j] = {}; }
                    var pb = base + ".programme." + j;
                    var compo = biPair({
                        label: "Zeneszerző",
                        huPath: pb + ".composer", enPath: pb + ".composer_en",
                        huValue: p.composer || "", enValue: p.composer_en || "",
                        commitHu: function (v) { p.composer = v; },
                        commitEn: function (v) { p.composer_en = v; },
                        huSpec: { max: 300 }, enSpec: { max: 300 },
                        maxlength: 300, after: notifyChange
                    });
                    var work = biPair({
                        label: "Mű",
                        huPath: pb + ".work", enPath: pb + ".work_en",
                        huValue: p.work || "", enValue: p.work_en || "",
                        commitHu: function (v) { p.work = v; },
                        commitEn: function (v) { p.work_en = v; },
                        huSpec: { max: 300 }, enSpec: { max: 300 },
                        maxlength: 300, after: notifyChange
                    });
                    var rm = el("button", {
                        class: "ad-linkbtn ad-danger ad-cprog-del", type: "button",
                        text: "Törlés", "aria-label": (j + 1) + ". mű törlése",
                        "data-focus-id": "concert-prog-del-" + j
                    });
                    rm.addEventListener("click", function () {
                        prog.splice(j, 1);
                        markDirty();
                        refreshSummary();
                        rebuildProgramme("concert-prog-add");
                    });
                    list.appendChild(el("div", { class: "ad-cprog-item" },
                        el("div", { class: "ad-cprog-grid" }, compo.node, work.node), rm));
                });
                var addProg = el("button", {
                    class: "ad-linkbtn ad-cprog-addbtn", type: "button", text: "+ Mű",
                    "data-focus-id": "concert-prog-add"
                });
                addProg.addEventListener("click", function () {
                    prog.push({ composer: "", composer_en: "", work: "", work_en: "" });
                    markDirty();
                    refreshSummary();
                    rebuildProgramme("concert-prog-new-" + (prog.length - 1));
                });
                progHost.replaceChildren(list, addProg);
                if (focus === "concert-prog-add") {
                    focusFocus("concert-prog-add");
                } else if (focus && focus.indexOf("concert-prog-new-") === 0) {
                    var jj = Number(focus.slice("concert-prog-new-".length));
                    focusPath(base + ".programme." + jj + ".composer");
                }
            }
            rebuildProgramme(null);

            // 3. Szöveg
            var secText = secBlock("Szöveg");
            secText.appendChild(biPair({
                label: "Közreműködők",
                huPath: base + ".collaborators", enPath: base + ".collaborators_en",
                huValue: c.collaborators || "", enValue: c.collaborators_en || "",
                commitHu: function (v) { c.collaborators = v; },
                commitEn: function (v) { c.collaborators_en = v; },
                huSpec: { max: 300 }, enSpec: { max: 300 },
                maxlength: 300, after: notifyChange
            }).node);
            secText.appendChild(biPair({
                label: "Leírás",
                huPath: base + ".text", enPath: base + ".text_en",
                huValue: c.text || "", enValue: c.text_en || "",
                commitHu: function (v) { c.text = v; },
                commitEn: function (v) { c.text_en = v; },
                huSpec: { max: 3000 }, enSpec: { max: 3000 },
                multiline: true, rows: 3, after: notifyChange
            }).node);
            wrap.appendChild(secText);
            return wrap;
        }

        renderList();
        renderDetail();
        syncMode();
        return [root];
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
        state.selectedConcert = c;
        state.concertDetailOpen = true;
        state.concertFilter = "upcoming";
        state.concertQuery = "";
        markDirty();
        updateTabStates();
        syncBar();
        renderSection();
        focusPath("koncertek." + (arr.length - 1) + ".date");
    }

    // ── 03 Projektek ─────────────────────────────────────────────────────
    // Mester–részlet szerkesztő (a Koncertek/Felvételek vázán): bal a
    // projekt-lista (sorszám, HU cím, alcím, kis kép-thumbnail, ↑/↓), jobb a
    // szerkesztő: Alap (Cím, Alcím, Leírás, Közreműködők — HU|EN pár „EN
    // hiányzik” badge-dzsel és HU → EN másolóval), Kép (előnézet, feltöltés/
    // csere, fókusz csúszkák, eltávolítás). Mobil ≤960: egy oszlop.

    // Közreműködők: egy inputban „ · ” (vagy új sor) választja el a neveket.
    function parseMembers(v) {
        return String(v == null ? "" : v).split(/[·\n]/)
            .map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length > 0; });
    }
    function projectMembersText(arr) {
        return Array.isArray(arr) ? arr.join(" · ") : "";
    }
    function projectTranslationPairs(p) {
        return [
            { label: "Cím EN", hu: p.title, en: p.title_en },
            { label: "Alcím EN", hu: p.sub, en: p.sub_en },
            { label: "Leírás EN", hu: p.desc, en: p.desc_en },
            { label: "Közreműködők EN", hu: projectMembersText(p.members), en: projectMembersText(p.members_en) }
        ];
    }
    function projectStats(p) {
        var total = 0, done = 0, missing = [];
        projectTranslationPairs(p).forEach(function (pair) {
            var hu = typeof pair.hu === "string" ? pair.hu.trim() : "";
            var en = typeof pair.en === "string" ? pair.en.trim() : "";
            if (!hu) return;
            total++;
            if (en) done++;
            else missing.push(pair.label);
        });
        return { total: total, done: done, missing: missing };
    }

    // ── Kliensoldali kép-kicsinyítés + feltöltés (slot: project) ─────────
    var IMG_MAX_SIDE = 1600;
    var IMG_JPEG_Q = 0.82;
    var IMG_MAX_BYTES = 1536 * 1024;

    function shrinkImageFile(file) {
        return new Promise(function (resolve, reject) {
            var url = null;
            var cleanup = function () {
                if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } url = null; }
            };
            var draw = function (source, sw, sh) {
                var scale = Math.min(1, IMG_MAX_SIDE / Math.max(sw || 1, sh || 1));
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
                    }, "image/jpeg", IMG_JPEG_Q);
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

    // Kicsinyít → JPEG blob → POST /api/admin/upload {data, mime, slot} → path.
    function uploadImageFile(file, slot) {
        return new Promise(function (resolve, reject) {
            if (!file || (typeof file.type === "string" && file.type && file.type.indexOf("image/") !== 0)) {
                var e0 = new Error("bad_type");
                e0.code = "bad_type";
                reject(e0);
                return;
            }
            shrinkImageFile(file).then(function (blob) {
                if (!blob) {
                    var e1 = new Error("encode");
                    e1.code = "bad_type";
                    throw e1;
                }
                if (blob.size > IMG_MAX_BYTES) {
                    var e2 = new Error("too_large");
                    e2.code = "too_large";
                    throw e2;
                }
                return blobToBase64(blob);
            }).then(function (b64) {
                return fetch("/api/admin/upload", {
                    method: "POST",
                    credentials: "same-origin",
                    cache: "no-store",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ data: b64, mime: "image/jpeg", slot: slot })
                }).catch(function () {
                    var en = new Error("network");
                    en.code = "network";
                    throw en;
                });
            }).then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (data) {
                    if (res.status === 401) {
                        var ea = new Error("auth");
                        ea.code = "auth";
                        throw ea;
                    }
                    if (!res.ok || !data || data.ok !== true || typeof data.path !== "string") {
                        var es = new Error("server");
                        es.code = "server";
                        es.serverMessage = data && typeof data.message === "string" ? data.message : "";
                        throw es;
                    }
                    resolve(data.path);
                });
            }).catch(reject);
        });
    }

    function uploadErrorMessage(err) {
        if (err && err.code === "too_large") return "A kép túl nagy.";
        if (err && err.code === "auth") return "A munkamenet lejárt. Jelentkezz be újra.";
        if (err && err.code === "network") return "Nem érkezett válasz a szervertől. Próbáld újra.";
        if (err && err.code === "server") return err.serverMessage || "A feltöltés nem sikerült.";
        return "Csak kép tölthető fel.";
    }

    function renderProjektek() {
        var list = state.draft.projektek;
        if (!Array.isArray(list)) { list = state.draft.projektek = []; }
        if (state.selectedProject && list.indexOf(state.selectedProject) === -1) {
            state.selectedProject = null;
            state.projectDetailOpen = false;
        }
        if (!state.selectedProject && list.length) state.selectedProject = list[0];

        var root = el("div", { class: "ad-conc ad-proj" });
        var listCol = el("div", { class: "ad-conc-list-col" });
        var detailCol = el("div", { class: "ad-conc-detail" });
        var rowUpdaters = [];
        var trSummary = el("p", { class: "ad-tr-summary" });
        var trMissing = el("p", { class: "ad-tr-missing", hidden: true });

        function refreshSummary() {
            var p = state.selectedProject;
            if (!p) {
                trSummary.textContent = "Fordítás: —";
                trMissing.textContent = "";
                trMissing.hidden = true;
                return;
            }
            var st = projectStats(p);
            trSummary.textContent = "Fordítás: " + st.done + " / " + st.total + " mező kész";
            if (st.missing.length) {
                trMissing.textContent = "Hiányzik: " + st.missing.join(", ");
                trMissing.hidden = false;
            } else {
                trMissing.textContent = "";
                trMissing.hidden = true;
            }
        }
        function notifyChange() {
            refreshSummary();
            rowUpdaters.forEach(function (fn) { fn(); });
        }
        function syncMode() {
            root.classList.toggle("is-mobile-detail",
                !!(state.projectDetailOpen && state.selectedProject));
        }

        var addBtn = el("button", {
            class: "ad-add ad-conc-add", type: "button", text: "+ Új projekt",
            "data-focus-id": "proj-add"
        });
        addBtn.addEventListener("click", addProject);
        var listHost = el("div", { class: "ad-conc-list ad-proj-list" });
        listCol.appendChild(el("div", { class: "ad-conc-tools" }, addBtn));
        listCol.appendChild(listHost);
        root.appendChild(listCol);
        root.appendChild(detailCol);

        function renderList() {
            rowUpdaters = [];
            listHost.replaceChildren();
            if (!list.length) {
                listHost.appendChild(el("div", { class: "ad-empty ad-conc-empty" },
                    el("p", { text: "Még nincs projekt. A „+ Új projekt” gombbal vehetsz fel egyet." })));
                return;
            }
            var ul = el("ul", { class: "ad-conc-ul" });
            list.forEach(function (p, i) { ul.appendChild(projectRow(p, i)); });
            listHost.appendChild(ul);
        }

        function projectRow(p, idx) {
            var selected = state.selectedProject === p;
            var thumb = el("span", { class: "ad-proj-thumb", "aria-hidden": "true" });
            var meta = el("span", { class: "ad-conc-row-meta", text: pad2(idx + 1) });
            var titleEl = el("span", { class: "ad-conc-row-title" });
            var subEl = el("span", { class: "ad-conc-row-sub" });
            var btn = el("button", {
                class: "ad-conc-row ad-proj-row", type: "button",
                "data-focus-id": "proj-row-" + idx,
                "aria-current": selected ? "true" : null
            }, thumb,
                el("span", { class: "ad-proj-rowtext" }, meta, titleEl, subEl));
            var thumbImg = null;
            var thumbSvg = null;
            function updateThumb() {
                var photo = typeof p.photo === "string" ? p.photo.trim() : "";
                if (photo) {
                    if (thumbSvg) {
                        if (thumbSvg.parentNode) thumbSvg.parentNode.removeChild(thumbSvg);
                        thumbSvg = null;
                    }
                    if (!thumbImg) {
                        thumbImg = document.createElement("img");
                        thumbImg.setAttribute("alt", "");
                        thumb.appendChild(thumbImg);
                    }
                    if (thumbImg.getAttribute("src") !== photo) thumbImg.setAttribute("src", photo);
                    thumbImg.style.objectFit = "cover";
                    thumbImg.style.objectPosition = typeof p.photoFocus === "string" ? p.photoFocus : "50% 20%";
                } else {
                    if (thumbImg) {
                        if (thumbImg.parentNode) thumbImg.parentNode.removeChild(thumbImg);
                        thumbImg = null;
                    }
                    if (!thumbSvg) {
                        thumbSvg = tulipSvg();
                        thumb.appendChild(thumbSvg);
                    }
                }
            }
            function update() {
                var tt = (p.title || "").trim();
                titleEl.textContent = tt || "Cím nélküli projekt";
                titleEl.classList.toggle("is-empty", !tt);
                var sub = (p.sub || "").trim();
                subEl.textContent = sub;
                subEl.hidden = !sub;
                updateThumb();
            }
            update();
            rowUpdaters.push(update);
            btn.addEventListener("click", function () { selectProject(p); });
            var upBtn = el("button", {
                class: "ad-tool ad-rec-up", type: "button", text: "↑",
                "aria-label": "Projekt feljebb", "data-focus-id": "proj-up-" + idx
            });
            var downBtn = el("button", {
                class: "ad-tool ad-rec-down", type: "button", text: "↓",
                "aria-label": "Projekt lejjebb", "data-focus-id": "proj-down-" + idx
            });
            if (idx === 0) upBtn.disabled = true;
            if (idx === list.length - 1) downBtn.disabled = true;
            upBtn.addEventListener("click", function () { moveProject(idx, -1, "row"); });
            downBtn.addEventListener("click", function () { moveProject(idx, 1, "row"); });
            return el("li", { class: "ad-conc-li" },
                el("div", { class: "ad-rec-rowwrap" }, btn,
                    el("div", { class: "ad-rec-rowtools" }, upBtn, downBtn)));
        }

        function selectProject(p) {
            state.selectedProject = p;
            state.projectDetailOpen = true;
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="proj-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8;
                if (top > 0) window.scrollTo(0, top);
            } else {
                focusFocus("proj-row-" + list.indexOf(p));
            }
        }

        function deleteProject(p) {
            var at = list.indexOf(p);
            if (at === -1) return;
            var neighbor = list[at + 1] || list[at - 1] || null;
            list.splice(at, 1);
            state.selectedProject = neighbor;
            if (!neighbor) state.projectDetailOpen = false;
            markDirty();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
            updateTabStates();
            syncBar();
            if (neighbor) {
                if (state.projectDetailOpen && isNarrow()) {
                    var back2 = detailCol.querySelector('[data-focus-id="proj-back"]');
                    if (back2) { try { back2.focus({ preventScroll: true }); } catch (e3) { back2.focus(); } }
                } else {
                    focusFocus("proj-row-" + list.indexOf(neighbor));
                }
            } else {
                focusFocus("proj-add");
            }
        }

        function renderDetail() {
            detailCol.replaceChildren();
            var p = state.selectedProject;
            if (!p || list.indexOf(p) === -1) {
                state.selectedProject = null;
                detailCol.appendChild(el("div", { class: "ad-conc-placeholder" },
                    el("p", { text: list.length
                        ? "Válassz projektet a listából."
                        : "Még nincs projekt. A „+ Új projekt” gombbal vehetsz fel egyet." })));
                return;
            }
            detailCol.appendChild(projectEditor(p, list.indexOf(p)));
        }

        function projectEditor(p, idx) {
            var base = "projektek." + idx;
            var wrap = el("div", { class: "ad-conc-editor ad-proj-editor" });

            var backBtn = el("button", {
                class: "ad-linkbtn ad-conc-back", type: "button",
                text: "← Vissza a listához", "data-focus-id": "proj-back"
            });
            backBtn.addEventListener("click", function () {
                state.projectDetailOpen = false;
                syncMode();
                var i2 = list.indexOf(p);
                if (i2 !== -1 && !focusFocus("proj-row-" + i2)) {
                    window.setTimeout(function () { focusFocus("proj-row-" + i2); }, 0);
                }
            });
            wrap.appendChild(backBtn);

            var headTitle = el("h2", { class: "ad-conc-head-title" });
            var tools = el("div", { class: "ad-conc-head-tools" });
            var edUp = el("button", {
                class: "ad-tool ad-rec-ed-tool", type: "button", text: "↑",
                "aria-label": "Projekt feljebb", "data-focus-id": "proj-ed-up"
            });
            var edDown = el("button", {
                class: "ad-tool ad-rec-ed-tool", type: "button", text: "↓",
                "aria-label": "Projekt lejjebb", "data-focus-id": "proj-ed-down"
            });
            if (idx === 0) edUp.disabled = true;
            if (idx === list.length - 1) edDown.disabled = true;
            edUp.addEventListener("click", function () { moveProject(idx, -1, "editor"); });
            edDown.addEventListener("click", function () { moveProject(idx, 1, "editor"); });
            var delBtn = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                "aria-label": "Projekt törlése", "data-focus-id": "proj-del"
            });
            function showTools() { tools.replaceChildren(edUp, edDown, delBtn); }
            delBtn.addEventListener("click", function () {
                var yes = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                    "data-focus-id": "proj-del-yes"
                });
                var no = el("button", {
                    class: "ad-linkbtn", type: "button", text: "Mégse",
                    "data-focus-id": "proj-del-no"
                });
                yes.addEventListener("click", function () { deleteProject(p); });
                no.addEventListener("click", function () { showTools(); focusFocus("proj-del"); });
                tools.replaceChildren(el("span", { class: "ad-confirm" },
                    el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
                try { no.focus(); } catch (e) { /* ignore */ }
            });
            showTools();

            function refreshHead() {
                var tt = (p.title || "").trim();
                headTitle.textContent = tt || "Cím nélküli projekt";
            }
            refreshHead();
            refreshSummary();

            wrap.appendChild(el("div", { class: "ad-conc-head" },
                el("div", { class: "ad-conc-head-main" }, headTitle),
                tools));
            wrap.appendChild(el("div", { class: "ad-tr" }, trSummary, trMissing));

            function secBlock(t) {
                return el("section", { class: "ad-sec" },
                    el("h3", { class: "ad-sec-title", text: t }));
            }

            // 1. Alap
            var secBase = secBlock("Alap");
            secBase.appendChild(biPair({
                label: "Cím",
                huPath: base + ".title", enPath: base + ".title_en",
                huValue: p.title || "", enValue: p.title_en || "",
                commitHu: function (v) { p.title = v; },
                commitEn: function (v) { p.title_en = v; },
                huSpec: { max: 120, required: true }, enSpec: { max: 120 },
                maxlength: 120, after: notifyChange
            }).node);
            secBase.appendChild(biPair({
                label: "Alcím",
                huPath: base + ".sub", enPath: base + ".sub_en",
                huValue: p.sub || "", enValue: p.sub_en || "",
                commitHu: function (v) { p.sub = v; },
                commitEn: function (v) { p.sub_en = v; },
                huSpec: { max: 120 }, enSpec: { max: 120 },
                maxlength: 120, after: notifyChange
            }).node);
            secBase.appendChild(biPair({
                label: "Leírás",
                huPath: base + ".desc", enPath: base + ".desc_en",
                huValue: p.desc || "", enValue: p.desc_en || "",
                commitHu: function (v) { p.desc = v; },
                commitEn: function (v) { p.desc_en = v; },
                huSpec: { max: 3000 }, enSpec: { max: 3000 },
                multiline: true, rows: 5, after: notifyChange
            }).node);
            secBase.appendChild(biPair({
                label: "Közreműködők",
                huPath: base + ".members", enPath: base + ".members_en",
                huValue: projectMembersText(p.members), enValue: projectMembersText(p.members_en),
                commitHu: function (v) { p.members = parseMembers(v); },
                commitEn: function (v) { p.members_en = parseMembers(v); },
                huSpec: { type: "members" }, enSpec: { type: "members" },
                after: notifyChange
            }).node);
            secBase.appendChild(el("p", { class: "ad-help ad-proj-help",
                text: "A közreműködőket „ · ” választja el (pl. Pethő Rebeka – fuvola · Csapó Boglárka – fuvola)." }));
            wrap.appendChild(secBase);

            // 2. Kép
            var secPhoto = secBlock("Kép");
            var preview = el("div", { class: "ad-proj-preview" });
            var msg = el("p", { class: "ad-proj-msg", role: "status", "aria-live": "polite" });
            var fileInput = el("input", {
                type: "file", accept: "image/*", class: "ad-proj-fileinput",
                "aria-label": "Projekt kép kiválasztása", hidden: true
            });
            var uploadBtn = el("button", {
                class: "ad-btn ad-proj-uploadbtn", type: "button", text: "Kép feltöltése",
                "data-focus-id": "proj-upload"
            });
            var removeBtn = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Kép eltávolítása",
                "data-focus-id": "proj-remove"
            });
            var focusX = el("input", {
                type: "range", min: "0", max: "100", step: "1",
                class: "ad-proj-range", "aria-label": "Fókusz X (%)"
            });
            var focusY = el("input", {
                type: "range", min: "0", max: "100", step: "1",
                class: "ad-proj-range", "aria-label": "Fókusz Y (%)"
            });
            var outX = el("span", { class: "ad-proj-focusout" });
            var outY = el("span", { class: "ad-proj-focusout" });

            function parseFocus(f) {
                var m = /^(\d{1,3})% (\d{1,3})%$/.exec(typeof f === "string" ? f.trim() : "");
                if (!m) return { x: 50, y: 20 };
                return { x: Math.min(100, Number(m[1])), y: Math.min(100, Number(m[2])) };
            }
            function setMsg(text, isError) {
                msg.textContent = text || "";
                msg.classList.toggle("is-error", !!isError && !!text);
                msg.classList.toggle("is-ok", !isError && !!text);
            }
            function refreshPhotoUI() {
                var src = typeof p.photo === "string" ? p.photo.trim() : "";
                var f = parseFocus(p.photoFocus);
                focusX.value = String(f.x);
                focusY.value = String(f.y);
                outX.textContent = f.x + "%";
                outY.textContent = f.y + "%";
                uploadBtn.textContent = src ? "Kép cseréje" : "Kép feltöltése";
                removeBtn.hidden = !src;
                if (src) {
                    var img = preview.querySelector("img");
                    if (!img) {
                        preview.replaceChildren();
                        img = document.createElement("img");
                        img.setAttribute("alt", "Projekt kép előnézete");
                        img.setAttribute("decoding", "async");
                        preview.appendChild(img);
                    }
                    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
                    img.style.objectFit = "cover";
                    img.style.objectPosition = f.x + "% " + f.y + "%";
                } else if (!preview.querySelector("svg") || preview.querySelector("img")) {
                    preview.replaceChildren(tulipSvg());
                }
            }
            uploadBtn.addEventListener("click", function () {
                try { fileInput.click(); } catch (e) { /* ignore */ }
            });
            fileInput.addEventListener("change", function () {
                var file = fileInput.files && fileInput.files[0];
                if (!file) return;
                uploadBtn.disabled = true;
                setMsg("Feltöltés…", false);
                uploadImageFile(file, "project").then(function (path) {
                    p.photo = path;
                    markDirty();
                    refreshPhotoUI();
                    rowUpdaters.forEach(function (fn) { fn(); });
                    setMsg("Kép feltöltve.", false);
                }).catch(function (err) {
                    setMsg(uploadErrorMessage(err), true);
                }).then(function () {
                    uploadBtn.disabled = false;
                    fileInput.value = "";
                });
            });
            removeBtn.addEventListener("click", function () {
                p.photo = "";
                markDirty();
                refreshPhotoUI();
                rowUpdaters.forEach(function (fn) { fn(); });
                setMsg("Kép eltávolítva.", false);
                focusFocus("proj-upload");
            });
            function onFocusChange() {
                var x = Math.max(0, Math.min(100, parseInt(focusX.value, 10) || 0));
                var y = Math.max(0, Math.min(100, parseInt(focusY.value, 10) || 0));
                p.photoFocus = x + "% " + y + "%";
                outX.textContent = x + "%";
                outY.textContent = y + "%";
                var img = preview.querySelector("img");
                if (img) img.style.objectPosition = x + "% " + y + "%";
                rowUpdaters.forEach(function (fn) { fn(); });
                markDirty();
            }
            focusX.addEventListener("input", onFocusChange);
            focusY.addEventListener("input", onFocusChange);

            var actions = el("div", { class: "ad-proj-photoactions" }, uploadBtn, removeBtn, fileInput);
            var fxRow = el("div", { class: "ad-proj-focusrow" },
                el("span", { class: "ad-proj-focuslabel", text: "Fókusz X" }), focusX, outX);
            var fyRow = el("div", { class: "ad-proj-focusrow" },
                el("span", { class: "ad-proj-focuslabel", text: "Fókusz Y" }), focusY, outY);
            refreshPhotoUI();
            secPhoto.appendChild(preview);
            secPhoto.appendChild(actions);
            secPhoto.appendChild(el("div", { class: "ad-proj-focus" }, fxRow, fyRow));
            secPhoto.appendChild(msg);
            wrap.appendChild(secPhoto);

            return wrap;
        }

        renderList();
        renderDetail();
        syncMode();
        refreshSummary();
        return [root];
    }

    function moveProject(idx, delta, source) {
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
        if (source === "editor") {
            if (delta === -1) {
                if (!focusFocus("proj-ed-up")) focusFocus("proj-ed-down");
            } else {
                if (!focusFocus("proj-ed-down")) focusFocus("proj-ed-up");
            }
            return;
        }
        var focusId;
        if (delta === -1) focusId = j === 0 ? "proj-down-" + j : "proj-up-" + j;
        else focusId = j === list.length - 1 ? "proj-up-" + j : "proj-down-" + j;
        focusFocus(focusId);
    }

    function addProject() {
        var list = state.draft.projektek;
        if (!Array.isArray(list)) { list = state.draft.projektek = []; }
        var p = {
            title: "", sub: "", desc: "", members: [],
            title_en: "", sub_en: "", desc_en: "", members_en: [],
            photo: "", photoFocus: "50% 20%"
        };
        list.push(p);
        state.selectedProject = p;
        state.projectDetailOpen = true;
        markDirty();
        updateTabStates();
        syncBar();
        renderSection();
        focusPath("projektek." + (list.length - 1) + ".title");
    }

    // ── 04 Felvételek ────────────────────────────────────────────────────
    // Mester–részlet szerkesztő (mint a Koncertek): bal a felvétel-lista
    // (sorszám, HU cím, EN cím, szolgáltató chip, ↑/↓), jobb a szerkesztő:
    // nagy link-beillesztő mező élő 16:9 beágyazás-előnézettel (YouTube,
    // Vimeo, Dailymotion, közvetlen videó fájl), alatta a Cím HU|EN pár
    // „EN hiányzik” badge-dzsel és HU → EN másolóval. A modell `video` mezője
    // típusos: YouTube = puszta 11 jegyű id, más: vimeo:<id>[?h=…],
    // dailymotion:<id>, file:<url>.
    function felvetelTitleOf(f) {
        if (!f.title || typeof f.title !== "object") f.title = { hu: "", en: "" };
        if (typeof f.title.hu !== "string") f.title.hu = "";
        if (typeof f.title.en !== "string") f.title.en = "";
        return f.title;
    }

    function felvetelStats() {
        var list = state.draft.felvetelek && Array.isArray(state.draft.felvetelek.items)
            ? state.draft.felvetelek.items : [];
        var total = 0, done = 0, missing = [];
        list.forEach(function (f, i) {
            var t = f && f.title && typeof f.title === "object" ? f.title : {};
            var hu = typeof t.hu === "string" ? t.hu.trim() : "";
            var en = typeof t.en === "string" ? t.en.trim() : "";
            if (!hu) return;
            total++;
            if (en) done++;
            else missing.push(pad2(i + 1) + " Cím EN");
        });
        return { total: total, done: done, missing: missing };
    }

    function renderFelvetelek() {
        var container = state.draft.felvetelek;
        if (!container || typeof container !== "object") container = state.draft.felvetelek = { items: [] };
        if (!Array.isArray(container.items)) container.items = [];
        var items = container.items;
        if (state.selectedFelvetel && items.indexOf(state.selectedFelvetel) === -1) {
            state.selectedFelvetel = null;
            state.felvetelDetailOpen = false;
        }
        if (!state.selectedFelvetel && items.length) state.selectedFelvetel = items[0];

        var root = el("div", { class: "ad-conc ad-rec" });
        var listCol = el("div", { class: "ad-conc-list-col" });
        var detailCol = el("div", { class: "ad-conc-detail" });
        var rowUpdaters = [];
        var trSummary = el("p", { class: "ad-tr-summary" });
        var trMissing = el("p", { class: "ad-tr-missing", hidden: true });

        function refreshSummary() {
            var st = felvetelStats();
            trSummary.textContent = "Fordítás: " + st.done + " / " + st.total + " mező kész";
            if (st.missing.length) {
                trMissing.textContent = "Hiányzik: " + st.missing.join(", ");
                trMissing.hidden = false;
            } else {
                trMissing.textContent = "";
                trMissing.hidden = true;
            }
        }
        function notifyChange() {
            refreshSummary();
            rowUpdaters.forEach(function (fn) { fn(); });
        }
        function syncMode() {
            root.classList.toggle("is-mobile-detail",
                !!(state.felvetelDetailOpen && state.selectedFelvetel));
        }

        var addBtn = el("button", {
            class: "ad-add ad-conc-add", type: "button", text: "+ Új felvétel",
            "data-focus-id": "felv-add"
        });
        addBtn.addEventListener("click", addFelvetel);
        var listHost = el("div", { class: "ad-conc-list ad-rec-list" });
        listCol.appendChild(el("div", { class: "ad-conc-tools" }, addBtn));
        listCol.appendChild(listHost);
        root.appendChild(listCol);
        root.appendChild(detailCol);

        function renderList() {
            rowUpdaters = [];
            listHost.replaceChildren();
            if (!items.length) {
                listHost.appendChild(el("div", { class: "ad-empty ad-conc-empty" },
                    el("p", { text: "Még nincs felvétel. A „+ Új felvétel” gombbal vehetsz fel egyet." })));
                return;
            }
            var ul = el("ul", { class: "ad-conc-ul" });
            items.forEach(function (f, i) { ul.appendChild(felvetelRow(f, i)); });
            listHost.appendChild(ul);
        }

        function felvetelRow(f, idx) {
            var title = felvetelTitleOf(f);
            var selected = state.selectedFelvetel === f;
            var meta = el("span", { class: "ad-conc-row-meta", text: pad2(idx + 1) });
            var chip = el("span", { class: "ad-chip", hidden: true });
            var top = el("span", { class: "ad-rec-row-top" }, meta, chip);
            var titleEl = el("span", { class: "ad-conc-row-title" });
            var sub = el("span", { class: "ad-conc-row-sub" });
            var btn = el("button", {
                class: "ad-conc-row ad-rec-row", type: "button",
                "data-focus-id": "felv-row-" + idx,
                "aria-current": selected ? "true" : null
            }, top, titleEl, sub);
            function update() {
                var tt = (title.hu || "").trim();
                titleEl.textContent = tt || "Cím nélküli felvétel";
                titleEl.classList.toggle("is-empty", !tt);
                var te = (title.en || "").trim();
                sub.textContent = te;
                sub.hidden = !te;
                var label = videoLabelOf(f.video || "");
                if (label) { chip.textContent = label; chip.hidden = false; }
                else { chip.textContent = ""; chip.hidden = true; }
            }
            update();
            rowUpdaters.push(update);
            btn.addEventListener("click", function () { selectFelvetel(f); });
            var upBtn = el("button", {
                class: "ad-tool ad-rec-up", type: "button", text: "↑",
                "aria-label": "Felvétel feljebb", "data-focus-id": "felv-up-" + idx
            });
            var downBtn = el("button", {
                class: "ad-tool ad-rec-down", type: "button", text: "↓",
                "aria-label": "Felvétel lejjebb", "data-focus-id": "felv-down-" + idx
            });
            if (idx === 0) upBtn.disabled = true;
            if (idx === items.length - 1) downBtn.disabled = true;
            upBtn.addEventListener("click", function () { moveFelvetel(idx, -1, "row"); });
            downBtn.addEventListener("click", function () { moveFelvetel(idx, 1, "row"); });
            return el("li", { class: "ad-conc-li" },
                el("div", { class: "ad-rec-rowwrap" }, btn,
                    el("div", { class: "ad-rec-rowtools" }, upBtn, downBtn)));
        }

        function selectFelvetel(f) {
            state.selectedFelvetel = f;
            state.felvetelDetailOpen = true;
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="felv-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8;
                if (top > 0) window.scrollTo(0, top);
            } else {
                focusFocus("felv-row-" + items.indexOf(f));
            }
        }

        function deleteFelvetel(f) {
            var at = items.indexOf(f);
            if (at === -1) return;
            var neighbor = items[at + 1] || items[at - 1] || null;
            items.splice(at, 1);
            videoRaw.delete(f);
            state.selectedFelvetel = neighbor;
            if (!neighbor) state.felvetelDetailOpen = false;
            markDirty();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
            updateTabStates();
            syncBar();
            if (neighbor) {
                if (state.felvetelDetailOpen && isNarrow()) {
                    var back2 = detailCol.querySelector('[data-focus-id="felv-back"]');
                    if (back2) { try { back2.focus({ preventScroll: true }); } catch (e3) { back2.focus(); } }
                } else {
                    focusFocus("felv-row-" + items.indexOf(neighbor));
                }
            } else {
                focusFocus("felv-add");
            }
        }

        function renderDetail() {
            detailCol.replaceChildren();
            var f = state.selectedFelvetel;
            if (!f || items.indexOf(f) === -1) {
                state.selectedFelvetel = null;
                detailCol.appendChild(el("div", { class: "ad-conc-placeholder" },
                    el("p", { text: items.length
                        ? "Válassz felvételt a listából."
                        : "Még nincs felvétel. A „+ Új felvétel” gombbal vehetsz fel egyet." })));
                return;
            }
            detailCol.appendChild(felvetelEditor(f, items.indexOf(f)));
        }

        function felvetelEditor(f, idx) {
            var base = "felvetelek.items." + idx;
            var title = felvetelTitleOf(f);
            var wrap = el("div", { class: "ad-conc-editor ad-rec-editor" });

            var backBtn = el("button", {
                class: "ad-linkbtn ad-conc-back", type: "button",
                text: "← Vissza a listához", "data-focus-id": "felv-back"
            });
            backBtn.addEventListener("click", function () {
                state.felvetelDetailOpen = false;
                syncMode();
                var i2 = items.indexOf(f);
                if (i2 !== -1 && !focusFocus("felv-row-" + i2)) {
                    window.setTimeout(function () { focusFocus("felv-row-" + i2); }, 0);
                }
            });
            wrap.appendChild(backBtn);

            var headTitle = el("h2", { class: "ad-conc-head-title" });
            var chip = el("span", { class: "ad-chip", hidden: true });
            var tools = el("div", { class: "ad-conc-head-tools" });
            var edUp = el("button", {
                class: "ad-tool ad-rec-ed-tool", type: "button", text: "↑",
                "aria-label": "Felvétel feljebb", "data-focus-id": "felv-ed-up"
            });
            var edDown = el("button", {
                class: "ad-tool ad-rec-ed-tool", type: "button", text: "↓",
                "aria-label": "Felvétel lejjebb", "data-focus-id": "felv-ed-down"
            });
            if (idx === 0) edUp.disabled = true;
            if (idx === items.length - 1) edDown.disabled = true;
            edUp.addEventListener("click", function () { moveFelvetel(idx, -1, "editor"); });
            edDown.addEventListener("click", function () { moveFelvetel(idx, 1, "editor"); });
            var delBtn = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                "aria-label": "Felvétel törlése", "data-focus-id": "felv-del"
            });
            function showTools() { tools.replaceChildren(edUp, edDown, delBtn); }
            delBtn.addEventListener("click", function () {
                var yes = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                    "data-focus-id": "felv-del-yes"
                });
                var no = el("button", {
                    class: "ad-linkbtn", type: "button", text: "Mégse",
                    "data-focus-id": "felv-del-no"
                });
                yes.addEventListener("click", function () { deleteFelvetel(f); });
                no.addEventListener("click", function () { showTools(); focusFocus("felv-del"); });
                tools.replaceChildren(el("span", { class: "ad-confirm" },
                    el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
                try { no.focus(); } catch (e) { /* ignore */ }
            });
            showTools();

            var matchLine = el("p", { class: "ad-rec-match", hidden: true });
            var preview = el("div", { class: "ad-rec-preview", hidden: true });

            function previewLabel() {
                return (title.hu || "").trim() || (title.en || "").trim() || "Videó előnézet";
            }
            function refreshHead() {
                var tt = (title.hu || "").trim();
                headTitle.textContent = tt || "Cím nélküli felvétel";
                var label = videoLabelOf(f.video || "");
                if (label) { chip.textContent = label; chip.hidden = false; }
                else { chip.textContent = ""; chip.hidden = true; }
            }
            function makeEmbedNode(info) {
                var label = previewLabel();
                if (info.kind === "video") {
                    var vEl = document.createElement("video");
                    vEl.setAttribute("controls", "");
                    vEl.setAttribute("playsinline", "");
                    vEl.setAttribute("preload", "metadata");
                    vEl.setAttribute("src", info.embed);
                    vEl.setAttribute("title", label);
                    return vEl;
                }
                var fr = document.createElement("iframe");
                fr.setAttribute("src", info.embed);
                fr.setAttribute("title", label);
                fr.setAttribute("loading", "lazy");
                fr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
                fr.setAttribute("allow", info.provider === "youtube" ? YT_EMBED_ALLOW : EMBED_ALLOW);
                fr.setAttribute("allowfullscreen", "");
                return fr;
            }
            function renderPreview(videoValue) {
                var info = parseVideo(videoValue == null ? (f.video || "") : videoValue);
                if (!info) {
                    matchLine.textContent = "";
                    matchLine.hidden = true;
                    preview.replaceChildren();
                    preview.hidden = true;
                    return;
                }
                matchLine.textContent = "✓ " + info.label + " · " + info.id;
                matchLine.hidden = false;
                preview.replaceChildren(makeEmbedNode(info));
                preview.hidden = false;
            }
            function syncPreviewTitle() {
                var node = preview.firstChild;
                if (node) node.setAttribute("title", previewLabel());
            }

            refreshHead();
            refreshSummary();

            wrap.appendChild(el("div", { class: "ad-conc-head" },
                el("div", { class: "ad-conc-head-main" }, headTitle, chip),
                tools));
            wrap.appendChild(el("div", { class: "ad-tr" }, trSummary, trMissing));

            function secBlock(t) {
                return el("section", { class: "ad-sec" },
                    el("h3", { class: "ad-sec-title", text: t }));
            }

            // 1. Videó — nagy link-beillesztő mező + élő beágyazás-előnézet
            var secVideo = secBlock("Videó");
            var rawVideo = videoRaw.has(f) ? videoRaw.get(f) : (f.video || "");
            var videoField = makeField({
                path: base + ".video", value: rawVideo,
                commit: function (v) {
                    videoRaw.set(f, v);
                    var info = parseVideo(v);
                    if (info) f.video = info.video;
                    else if (v.trim() === "") f.video = "";
                    // érvénytelen link: a modell nem változik, a nyers szöveg marad
                    refreshHead();
                    renderPreview(v);
                    notifyChange();
                },
                spec: { type: "video", required: true },
                maxlength: 500, inputmode: "url",
                labelText: "Videó link",
                placeholder: "Illeszd be a videó linkjét (YouTube, Vimeo, Dailymotion vagy közvetlen videó URL)"
            });
            videoField.input.classList.add("ad-rec-paste");
            videoField.input.addEventListener("blur", function () {
                var v = videoField.input.value;
                videoRaw.set(f, v);
                var info = parseVideo(v);
                if (info) f.video = info.video;
                else if (v.trim() === "") f.video = "";
                refreshHead();
                renderPreview(v);
                notifyChange();
                markDirty();
            });
            renderPreview(rawVideo);
            secVideo.appendChild(videoField.node);
            secVideo.appendChild(matchLine);
            secVideo.appendChild(preview);
            wrap.appendChild(secVideo);

            // 2. Cím — HU|EN pár (badge + HU → EN másoló a biPair-ban)
            var secTitle = secBlock("Cím");
            secTitle.appendChild(biPair({
                label: null, srLabel: "Cím",
                huPath: base + ".title.hu", enPath: base + ".title.en",
                huValue: title.hu, enValue: title.en,
                commitHu: function (v) { title.hu = v; },
                commitEn: function (v) { title.en = v; },
                huSpec: { max: 160, required: true }, enSpec: { max: 160 },
                maxlength: 160,
                after: function () {
                    refreshHead();
                    syncPreviewTitle();
                    notifyChange();
                }
            }).node);
            wrap.appendChild(secTitle);

            return wrap;
        }

        renderList();
        renderDetail();
        syncMode();
        refreshSummary();
        return [root];
    }

    function moveFelvetel(idx, delta, source) {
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
        if (source === "editor") {
            if (delta === -1) {
                if (!focusFocus("felv-ed-up")) focusFocus("felv-ed-down");
            } else {
                if (!focusFocus("felv-ed-down")) focusFocus("felv-ed-up");
            }
            return;
        }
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
        state.selectedFelvetel = f;
        state.felvetelDetailOpen = true;
        markDirty();
        updateTabStates();
        syncBar();
        renderSection();
        focusPath("felvetelek.items." + (container.items.length - 1) + ".video");
    }

    // ── 05 Életrajz: mester–részlet szerkesztő (a .ad-conc vázra épül) ────
    // Bal: a szekciók listája (index + cím HU + elem-szám), „+ Új szekció”.
    // Jobb: Cím HU|EN, Szöveg HU|EN (textarea, 4 sor), Lista — Listacím
    // HU|EN + elemek [Jelölő][HU][EN][törlés], „+ Elem”; szekció ↑↓ + Törlés
    // inline megerősítéssel. Fordítás-összesítő a fejlécben (EN hiányzik
    // badge + HU → EN másoló a biPair-ban, elemnél kompaktban).
    function renderEletrajz() {
        var container = state.draft.eletrajz;
        if (!container || typeof container !== "object") container = state.draft.eletrajz = { sections: [] };
        if (!Array.isArray(container.sections)) container.sections = [];
        var items = container.sections;
        if (state.selectedEletrajz && items.indexOf(state.selectedEletrajz) === -1) {
            state.selectedEletrajz = null;
            state.eletrajzDetailOpen = false;
        }
        if (!state.selectedEletrajz && items.length) state.selectedEletrajz = items[0];

        var root = el("div", { class: "ad-conc ad-ele" });
        var listCol = el("div", { class: "ad-conc-list-col" });
        var detailCol = el("div", { class: "ad-conc-detail" });
        var rowUpdaters = [];
        var trSummary = el("p", { class: "ad-tr-summary" });
        var trMissing = el("p", { class: "ad-tr-missing", hidden: true });

        function refreshSummary() {
            var st = eletrajzStats();
            trSummary.textContent = "Fordítás: " + st.done + " / " + st.total + " mező kész";
            if (st.missing.length) {
                trMissing.textContent = "Hiányzik: " + st.missing.join(", ");
                trMissing.hidden = false;
            } else {
                trMissing.textContent = "";
                trMissing.hidden = true;
            }
        }
        function notifyChange() {
            refreshSummary();
            rowUpdaters.forEach(function (fn) { fn(); });
        }
        function syncMode() {
            root.classList.toggle("is-mobile-detail",
                !!(state.eletrajzDetailOpen && state.selectedEletrajz));
        }

        var addBtn = el("button", {
            class: "ad-add ad-conc-add", type: "button", text: "+ Új szekció",
            "data-focus-id": "ele-add"
        });
        addBtn.addEventListener("click", addEletrajzSection);
        var listHost = el("div", { class: "ad-conc-list ad-ele-list" });
        listCol.appendChild(el("div", { class: "ad-conc-tools" }, addBtn));
        listCol.appendChild(listHost);
        root.appendChild(listCol);
        root.appendChild(detailCol);

        function renderList() {
            rowUpdaters = [];
            listHost.replaceChildren();
            if (!items.length) {
                listHost.appendChild(el("div", { class: "ad-empty ad-conc-empty" },
                    el("p", { text: "Még nincs szekció. A „+ Új szekció” gombbal vehetsz fel egyet." })));
                return;
            }
            var ul = el("ul", { class: "ad-conc-ul" });
            items.forEach(function (s, i) { ul.appendChild(eletrajzRow(s, i)); });
            listHost.appendChild(ul);
        }

        function eletrajzRow(s, idx) {
            var title = s && s.title && typeof s.title === "object" ? s.title : {};
            var list = s && s.list && typeof s.list === "object" ? s.list : {};
            var selected = state.selectedEletrajz === s;
            var meta = el("span", { class: "ad-conc-row-meta", text: pad2(idx + 1) });
            var titleEl = el("span", { class: "ad-conc-row-title" });
            var sub = el("span", { class: "ad-conc-row-sub" });
            var btn = el("button", {
                class: "ad-conc-row ad-ele-row", type: "button",
                "data-focus-id": "ele-row-" + idx,
                "aria-current": selected ? "true" : null
            }, meta, titleEl, sub);
            function update() {
                var tt = (typeof title.hu === "string" ? title.hu : "").trim();
                titleEl.textContent = tt || "Cím nélküli szekció";
                titleEl.classList.toggle("is-empty", !tt);
                var lt = list.title && typeof list.title === "object" && typeof list.title.hu === "string"
                    ? list.title.hu.trim() : "";
                var n = Array.isArray(list.items) ? list.items.length : 0;
                sub.textContent = (lt ? lt + " · " : "") + n + " elem";
            }
            update();
            rowUpdaters.push(update);
            btn.addEventListener("click", function () { selectEletrajz(s); });
            var upBtn = el("button", {
                class: "ad-tool ad-ele-up", type: "button", text: "↑",
                "aria-label": "Szekció feljebb", "data-focus-id": "ele-up-" + idx
            });
            var downBtn = el("button", {
                class: "ad-tool ad-ele-down", type: "button", text: "↓",
                "aria-label": "Szekció lejjebb", "data-focus-id": "ele-down-" + idx
            });
            if (idx === 0) upBtn.disabled = true;
            if (idx === items.length - 1) downBtn.disabled = true;
            upBtn.addEventListener("click", function () { moveEletrajzSection(idx, -1, "row"); });
            downBtn.addEventListener("click", function () { moveEletrajzSection(idx, 1, "row"); });
            return el("li", { class: "ad-conc-li" },
                el("div", { class: "ad-ele-rowwrap" }, btn,
                    el("div", { class: "ad-ele-rowtools" }, upBtn, downBtn)));
        }

        function selectEletrajz(s) {
            state.selectedEletrajz = s;
            state.eletrajzDetailOpen = true;
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="ele-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8;
                if (top > 0) window.scrollTo(0, top);
            } else {
                focusFocus("ele-row-" + items.indexOf(s));
            }
        }

        function deleteEletrajzSection(s) {
            var at = items.indexOf(s);
            if (at === -1) return;
            var neighbor = items[at + 1] || items[at - 1] || null;
            items.splice(at, 1);
            state.selectedEletrajz = neighbor;
            if (!neighbor) state.eletrajzDetailOpen = false;
            markDirty();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
            syncBar();
            if (neighbor) {
                if (state.eletrajzDetailOpen && isNarrow()) {
                    var back2 = detailCol.querySelector('[data-focus-id="ele-back"]');
                    if (back2) { try { back2.focus({ preventScroll: true }); } catch (e3) { back2.focus(); } }
                } else {
                    focusFocus("ele-row-" + items.indexOf(neighbor));
                }
            } else {
                focusFocus("ele-add");
            }
        }

        function renderDetail() {
            detailCol.replaceChildren();
            var s = state.selectedEletrajz;
            if (!s || items.indexOf(s) === -1) {
                state.selectedEletrajz = null;
                detailCol.appendChild(el("div", { class: "ad-conc-placeholder" },
                    el("p", { text: items.length
                        ? "Válassz szekciót a listából."
                        : "Még nincs szekció. A „+ Új szekció” gombbal vehetsz fel egyet." })));
                return;
            }
            detailCol.appendChild(eletrajzEditor(s, items.indexOf(s)));
        }

        function eletrajzEditor(s, idx) {
            var base = "eletrajz.sections." + idx;
            var norm = normalizeEletrajzSection(s);
            if (!s.title || typeof s.title !== "object") s.title = norm.title;
            if (!s.text || typeof s.text !== "object") s.text = norm.text;
            if (!s.list || typeof s.list !== "object") s.list = norm.list;
            if (!s.list.title || typeof s.list.title !== "object") s.list.title = norm.list.title;
            if (!Array.isArray(s.list.items)) s.list.items = norm.list.items;
            var title = s.title, text = s.text, list = s.list;
            var wrap = el("div", { class: "ad-conc-editor ad-ele-editor" });

            var backBtn = el("button", {
                class: "ad-linkbtn ad-conc-back", type: "button",
                text: "← Vissza a listához", "data-focus-id": "ele-back"
            });
            backBtn.addEventListener("click", function () {
                state.eletrajzDetailOpen = false;
                syncMode();
                var i2 = items.indexOf(s);
                if (i2 !== -1 && !focusFocus("ele-row-" + i2)) {
                    window.setTimeout(function () { focusFocus("ele-row-" + i2); }, 0);
                }
            });
            wrap.appendChild(backBtn);

            var headTitle = el("h2", { class: "ad-conc-head-title" });
            var tools = el("div", { class: "ad-conc-head-tools" });
            var edUp = el("button", {
                class: "ad-tool ad-ele-ed-tool", type: "button", text: "↑",
                "aria-label": "Szekció feljebb", "data-focus-id": "ele-ed-up"
            });
            var edDown = el("button", {
                class: "ad-tool ad-ele-ed-tool", type: "button", text: "↓",
                "aria-label": "Szekció lejjebb", "data-focus-id": "ele-ed-down"
            });
            if (idx === 0) edUp.disabled = true;
            if (idx === items.length - 1) edDown.disabled = true;
            edUp.addEventListener("click", function () { moveEletrajzSection(idx, -1, "editor"); });
            edDown.addEventListener("click", function () { moveEletrajzSection(idx, 1, "editor"); });
            var delBtn = el("button", {
                class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                "aria-label": "Szekció törlése", "data-focus-id": "ele-del"
            });
            function showTools() { tools.replaceChildren(edUp, edDown, delBtn); }
            delBtn.addEventListener("click", function () {
                var yes = el("button", {
                    class: "ad-linkbtn ad-danger", type: "button", text: "Igen",
                    "data-focus-id": "ele-del-yes"
                });
                var no = el("button", {
                    class: "ad-linkbtn", type: "button", text: "Mégse",
                    "data-focus-id": "ele-del-no"
                });
                yes.addEventListener("click", function () { deleteEletrajzSection(s); });
                no.addEventListener("click", function () { showTools(); focusFocus("ele-del"); });
                tools.replaceChildren(el("span", { class: "ad-confirm" },
                    el("span", { class: "ad-confirm-text", text: "Biztosan?" }), yes, no));
                try { no.focus(); } catch (e) { /* ignore */ }
            });
            showTools();

            function refreshHead() {
                var tt = (typeof title.hu === "string" ? title.hu : "").trim();
                headTitle.textContent = pad2(idx + 1) + " " + (tt || "Cím nélküli szekció");
            }
            refreshHead();
            refreshSummary();

            wrap.appendChild(el("div", { class: "ad-conc-head" },
                el("div", { class: "ad-conc-head-main" }, headTitle),
                tools));
            wrap.appendChild(el("div", { class: "ad-tr" }, trSummary, trMissing));

            function secBlock(t) {
                return el("section", { class: "ad-sec" },
                    el("h3", { class: "ad-sec-title", text: t }));
            }

            // 1. Cím — HU|EN pár (badge + HU → EN másoló a biPair-ban)
            var secTitle = secBlock("Cím");
            secTitle.appendChild(biPair({
                label: null, srLabel: "Szekció címe",
                huPath: base + ".title.hu", enPath: base + ".title.en",
                huValue: title.hu, enValue: title.en,
                commitHu: function (v) { title.hu = v; },
                commitEn: function (v) { title.en = v; },
                huSpec: { max: 120 }, enSpec: { max: 120 },
                maxlength: 120,
                after: function () { refreshHead(); notifyChange(); }
            }).node);
            wrap.appendChild(secTitle);

            // 2. Szöveg — HU|EN textarea (4 sor)
            var secText = secBlock("Szöveg");
            secText.appendChild(biPair({
                label: null, srLabel: "Bekezdés",
                huPath: base + ".text.hu", enPath: base + ".text.en",
                huValue: text.hu, enValue: text.en,
                commitHu: function (v) { text.hu = v; },
                commitEn: function (v) { text.en = v; },
                huSpec: { max: 3000 }, enSpec: { max: 3000 },
                multiline: true, rows: 4, maxlength: 3000,
                after: function () { notifyChange(); }
            }).node);
            wrap.appendChild(secText);

            // 3. Lista — Listacím HU|EN + elemek [Jelölő][HU][EN][törlés]
            var secList = secBlock("Lista");
            secList.appendChild(biPair({
                label: "Listacím", srLabel: "Lista címe",
                huPath: base + ".list.title.hu", enPath: base + ".list.title.en",
                huValue: list.title.hu, enValue: list.title.en,
                commitHu: function (v) { list.title.hu = v; },
                commitEn: function (v) { list.title.en = v; },
                huSpec: { max: 120 }, enSpec: { max: 120 },
                maxlength: 120,
                after: function () { notifyChange(); }
            }).node);

            var itemHost = el("div", { class: "ad-ele-items" });
            var addItemBtn = el("button", {
                class: "ad-linkbtn ad-ele-itemadd", type: "button", text: "+ Elem",
                "aria-label": "Új elem a listához", "data-focus-id": "ele-item-add"
            });
            addItemBtn.addEventListener("click", function () {
                list.items.push({ label: "", hu: "", en: "" });
                markDirty();
                renderItemList();
                notifyChange();
                focusPath(base + ".list.items." + (list.items.length - 1) + ".hu");
            });

            function itemRow(it, j) {
                var ib = base + ".list.items." + j;
                var row = el("div", { class: "ad-ele-itemrow" });

                var badge = el("span", { class: "ad-missing", hidden: true, text: "EN hiányzik" });
                var copyId = "ele-item-copy-" + j;
                var copyBtn = el("button", {
                    class: "ad-minibtn", type: "button", text: "HU → EN",
                    "aria-label": "A magyar szöveg átemelése az angol mezőbe",
                    "data-focus-id": copyId
                });

                var huField = null, enField = null;
                function syncItemBadge() {
                    var hu = huField ? huField.input.value : "";
                    var en = enField ? enField.input.value : "";
                    badge.hidden = !(hu.trim().length > 0 && en.trim().length === 0);
                }
                function onItemInput() {
                    syncItemBadge();
                    notifyChange();
                }

                var labelField = makeField({
                    path: ib + ".label", value: it.label || "",
                    commit: function (v) { it.label = v; },
                    spec: { max: 40 }, maxlength: 40,
                    placeholder: "pl. 2019", labelText: "Jelölő",
                    srPrefix: "Elem " + (j + 1) + " jelölője"
                });
                huField = makeField({
                    path: ib + ".hu", value: it.hu || "",
                    commit: function (v) { it.hu = v; },
                    spec: { max: 300 }, maxlength: 300,
                    labelText: "HU", srPrefix: "Elem " + (j + 1), after: onItemInput
                });
                enField = makeField({
                    path: ib + ".en", value: it.en || "",
                    commit: function (v) { it.en = v; },
                    spec: { max: 300 }, maxlength: 300,
                    placeholder: "EN — hiányzik", labelText: "EN",
                    srPrefix: "Elem " + (j + 1), after: onItemInput
                });
                var enWrap = el("div", { class: "ad-ele-encell" },
                    el("div", { class: "ad-ele-enhead" }, badge, copyBtn), enField.node);
                copyBtn.addEventListener("click", function () {
                    enField.input.value = huField.input.value;
                    enField.input.dispatchEvent(new Event("input", { bubbles: true }));
                    focusFocus(copyId);
                });
                syncItemBadge();

                var toolsCell = el("div", { class: "ad-ele-itemtools" });
                var delBtn = el("button", {
                    class: "ad-tool ad-ele-itemdel", type: "button", text: "×",
                    "aria-label": "Elem törlése", "data-focus-id": "ele-item-del-" + j
                });
                delBtn.addEventListener("click", function () {
                    var confirmBar = el("div", { class: "ad-ele-confirmbar" });
                    var yes = el("button", {
                        class: "ad-linkbtn ad-danger", type: "button", text: "Törlés",
                        "data-focus-id": "ele-item-del-yes-" + j
                    });
                    var no = el("button", {
                        class: "ad-linkbtn", type: "button", text: "Mégse",
                        "data-focus-id": "ele-item-del-no-" + j
                    });
                    var removeBar = function () {
                        if (confirmBar.parentNode) confirmBar.parentNode.removeChild(confirmBar);
                    };
                    yes.addEventListener("click", function () {
                        var k = list.items.indexOf(it);
                        if (k === -1) return;
                        removeBar();
                        list.items.splice(k, 1);
                        markDirty();
                        renderItemList();
                        notifyChange();
                        var next = Math.min(k, list.items.length - 1);
                        if (next >= 0) focusPath(base + ".list.items." + next + ".hu");
                        else focusFocus("ele-item-add");
                    });
                    no.addEventListener("click", function () {
                        removeBar();
                        focusFocus("ele-item-del-" + j);
                    });
                    confirmBar.appendChild(el("span", { class: "ad-confirm-text", text: "Biztosan törlöd?" }));
                    confirmBar.appendChild(yes);
                    confirmBar.appendChild(no);
                    row.appendChild(confirmBar);
                    try { no.focus(); } catch (e) { /* ignore */ }
                });
                toolsCell.appendChild(delBtn);

                row.appendChild(labelField.node);
                row.appendChild(huField.node);
                row.appendChild(enWrap);
                row.appendChild(toolsCell);
                return row;
            }

            function renderItemList() {
                itemHost.replaceChildren();
                if (!list.items.length) {
                    itemHost.appendChild(el("p", { class: "ad-help ad-ele-itemempty",
                        text: "Még nincs elem. A „+ Elem” gombbal adhatsz hozzá." }));
                    return;
                }
                itemHost.appendChild(el("div", { class: "ad-ele-item-heads", "aria-hidden": "true" },
                    el("span", { text: "Jelölő" }),
                    el("span", { text: "HU" }),
                    el("span", { text: "EN" }),
                    el("span", { text: "" })));
                list.items.forEach(function (it, j) { itemHost.appendChild(itemRow(it, j)); });
            }
            renderItemList();
            secList.appendChild(itemHost);
            secList.appendChild(el("div", { class: "ad-ele-itemaddrow" }, addItemBtn));
            wrap.appendChild(secList);

            return wrap;
        }

        renderList();
        renderDetail();
        syncMode();
        refreshSummary();
        return [root];
    }

    function moveEletrajzSection(idx, delta, source) {
        var list = state.draft.eletrajz && state.draft.eletrajz.sections;
        if (!Array.isArray(list)) return;
        var j = idx + delta;
        if (j < 0 || j >= list.length) return;
        var tmp = list[idx];
        list[idx] = list[j];
        list[j] = tmp;
        markDirty();
        renderSection();
        syncBar();
        if (source === "editor") {
            if (delta === -1) {
                if (!focusFocus("ele-ed-up")) focusFocus("ele-ed-down");
            } else {
                if (!focusFocus("ele-ed-down")) focusFocus("ele-ed-up");
            }
            return;
        }
        var focusId;
        if (delta === -1) focusId = j === 0 ? "ele-down-" + j : "ele-up-" + j;
        else focusId = j === list.length - 1 ? "ele-up-" + j : "ele-down-" + j;
        focusFocus(focusId);
    }

    function addEletrajzSection() {
        var container = state.draft.eletrajz;
        if (!container || typeof container !== "object") container = state.draft.eletrajz = { sections: [] };
        if (!Array.isArray(container.sections)) container.sections = [];
        var s = normalizeEletrajzSection(null);
        container.sections.push(s);
        state.selectedEletrajz = s;
        state.eletrajzDetailOpen = true;
        markDirty();
        syncBar();
        renderSection();
        focusPath("eletrajz.sections." + (container.sections.length - 1) + ".title.hu");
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
                [baseP + ".members", { type: "members" }, projectMembersText(proj.members)],
                [baseP + ".title_en", { max: 120 }, proj.title_en || ""],
                [baseP + ".sub_en", { max: 120 }, proj.sub_en || ""],
                [baseP + ".desc_en", { max: 3000 }, proj.desc_en || ""],
                [baseP + ".members_en", { type: "members" }, projectMembersText(proj.members_en)],
                [baseP + ".photo", { max: 400, type: "photo" }, proj.photo || ""],
                [baseP + ".photoFocus", { type: "focus" }, proj.photoFocus || ""]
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

        var esek = d.eletrajz && Array.isArray(d.eletrajz.sections) ? d.eletrajz.sections : [];
        if (esek.length > 50) {
            return { section: "eletrajz", path: "eletrajz.sections", message: "Túl sok szekció (legfeljebb 50)." };
        }
        for (var ei = 0; ei < esek.length; ei++) {
            var es = esek[ei] || {};
            var baseE = "eletrajz.sections." + ei;
            var etitle = es.title && typeof es.title === "object" ? es.title : {};
            var etext = es.text && typeof es.text === "object" ? es.text : {};
            var elist = es.list && typeof es.list === "object" ? es.list : {};
            var eltitle = elist.title && typeof elist.title === "object" ? elist.title : {};
            var eitems = Array.isArray(elist.items) ? elist.items : [];
            var echecks = [
                [baseE + ".title.hu", { max: 120 }, etitle.hu || ""],
                [baseE + ".title.en", { max: 120 }, etitle.en || ""],
                [baseE + ".text.hu", { max: 3000 }, etext.hu || ""],
                [baseE + ".text.en", { max: 3000 }, etext.en || ""],
                [baseE + ".list.title.hu", { max: 120 }, eltitle.hu || ""],
                [baseE + ".list.title.en", { max: 120 }, eltitle.en || ""]
            ];
            for (var eq = 0; eq < echecks.length; eq++) {
                var emsg = validateValue(echecks[eq][1], echecks[eq][2]);
                if (emsg) return { section: "eletrajz", path: echecks[eq][0], message: emsg };
            }
            if (eitems.length > 60) {
                return { section: "eletrajz", path: baseE + ".list.items", message: "Túl sok elem (legfeljebb 60)." };
            }
            for (var ej = 0; ej < eitems.length; ej++) {
                var eit = eitems[ej] || {};
                var baseI = baseE + ".list.items." + ej;
                var ichecks = [
                    [baseI + ".label", { max: 40 }, eit.label || ""],
                    [baseI + ".hu", { max: 300 }, eit.hu || ""],
                    [baseI + ".en", { max: 300 }, eit.en || ""]
                ];
                for (var iq = 0; iq < ichecks.length; iq++) {
                    var imsg = validateValue(ichecks[iq][1], ichecks[iq][2]);
                    if (imsg) return { section: "eletrajz", path: ichecks[iq][0], message: imsg };
                }
            }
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
            if (c) { state.selectedConcert = c; state.concertDetailOpen = true; }
        }
        m = /^projektek\.(\d+)\./.exec(path);
        if (m) {
            var p = state.draft.projektek[Number(m[1])];
            if (p) { state.selectedProject = p; state.projectDetailOpen = true; }
        }
        m = /^felvetelek\.items\.(\d+)\./.exec(path);
        if (m) {
            var farr = state.draft.felvetelek && state.draft.felvetelek.items;
            var fitem = farr ? farr[Number(m[1])] : null;
            if (fitem) { state.selectedFelvetel = fitem; state.felvetelDetailOpen = true; }
        }
        m = /^eletrajz\.sections\.(\d+)\./.exec(path);
        if (m) {
            var earr = state.draft.eletrajz && state.draft.eletrajz.sections;
            var eitem = earr ? earr[Number(m[1])] : null;
            if (eitem) { state.selectedEletrajz = eitem; state.eletrajzDetailOpen = true; }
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
        state.selectedConcert = null;
        state.concertDetailOpen = false;
        state.openProject = null;
        state.selectedProject = null;
        state.projectDetailOpen = false;
        state.selectedFelvetel = null;
        state.felvetelDetailOpen = false;
        state.selectedEletrajz = null;
        state.eletrajzDetailOpen = false;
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
            state.selectedConcert = null;
            state.concertDetailOpen = false;
            state.openProject = null;
            state.selectedProject = null;
            state.projectDetailOpen = false;
            state.selectedFelvetel = null;
            state.felvetelDetailOpen = false;
            state.selectedEletrajz = null;
            state.eletrajzDetailOpen = false;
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
