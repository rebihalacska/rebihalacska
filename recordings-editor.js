"use strict";
// ── Felvétel-szerkesztő (mester–részlet, közös modul) ─────────────────────
// Egy helyen él a felvétel-lista és a hozzá tartozó szerkesztő: az /admin/
// lap Felvételek füle és a /felvetelek/ lap szerkesztő nézete (bejelentkezve,
// inline edit módban) ugyanezt a modult mountolja. A modul nem tud az admin
// state-ről: a `felvetelek` szekciót (`opts.model` = `{ items: [...] }`) és a
// változás-hookot (`opts.onChange`) opcióként kapja. A lista/szerkesztő
// UI-állapotát (kijelölt felvétel, mobil részlet-nézet) a hívó `opts.ui`
// objektumában tárolja, a mező-validálás „megérintett” térképét az
// `ui.touched`-ben.
//
// Használat:
//   var handle = window.RebiRecordingsEditor.mount(host, {
//       model: felvetelekSection, ui: state, onChange: markDirty
//   });
//   handle.destroy();
(function () {
    if (window.RebiRecordingsEditor) return;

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
    // (vimeo:<id>[?h=…], dailymotion:<id>, file:<url>). Visszaad:
    // descriptor vagy null.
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

    // A link-mező kezdőértéke: a modellben tárolt típusos értékből (puszta
    // YouTube-id, vimeo:<id>, dailymotion:<id>, file:<url>) a SZERKESZTHETŐ
    // teljes linket mutatja (pl. https://www.youtube.com/watch?v=<id>), hogy
    // a mezőben a link álljon, ne a nyers azonosító.
    function videoDisplay(video) {
        var s = typeof video === "string" ? video.trim() : "";
        if (!s) return "";
        if (/^[A-Za-z0-9_-]{11}$/.test(s)) return "https://www.youtube.com/watch?v=" + s;
        var vm = /^vimeo:(\d+)(\?h=[0-9a-fA-F]+)?$/.exec(s);
        if (vm) return "https://vimeo.com/" + vm[1] + (vm[2] || "");
        var dm = /^dailymotion:([A-Za-z0-9]+)$/.exec(s);
        if (dm) return "https://www.dailymotion.com/video/" + dm[1];
        var fm = /^file:(https?:\/\/\S+)$/.exec(s);
        if (fm) return fm[1];
        return s;
    }

    function mount(host, opts) {
        if (!host) throw new Error("RebiRecordingsEditor.mount: host hiányzik");
        opts = opts || {};
        var model = opts.model;
        if (!model || typeof model !== "object") {
            throw new Error("RebiRecordingsEditor.mount: model hiányzik");
        }
        if (!Array.isArray(model.items)) model.items = [];
        var ui = opts.ui || {};
        if (ui.selectedFelvetel === undefined) ui.selectedFelvetel = null;
        if (ui.felvetelDetailOpen === undefined) ui.felvetelDetailOpen = false;
        var touched = ui.touched || (ui.touched = {});
        var destroyed = false;
        var rowUpdaters = [];
        // A videó-mező nyers beírása (lehet teljes link vagy típusos érték): az
        // input ezt mutatja, a modellbe (item.video) mindig a normalizált,
        // típusos alak kerül. WeakMap: nem szivárog a piszkozat JSON-jába.
        var videoRaw = new WeakMap();

        function onChange() {
            if (destroyed) return;
            if (typeof opts.onChange === "function") opts.onChange();
        }

        // ── DOM helpers ─────────────────────────────────────────────────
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
        function pad2(n) { return (n < 10 ? "0" : "") + n; }
        function slug(s) { return String(s).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
        function fid(path) { return "ad-f-" + slug(path); }
        function autosize(area) {
            if (!area || !area.isConnected) return;
            area.style.height = "auto";
            var h = area.scrollHeight;
            if (h > 0) area.style.height = (h + 2) + "px";
        }
        function isNarrow() {
            try { return window.matchMedia("(max-width: 960px)").matches; }
            catch (e) { return window.innerWidth <= 960; }
        }
        function focusFocus(focusId, preventScroll) {
            var node = host.querySelector('[data-focus-id="' + focusId + '"]');
            if (node && !node.disabled) {
                try { node.focus({ preventScroll: !!preventScroll }); } catch (e) { node.focus(); }
                return true;
            }
            return false;
        }
        function focusPath(path) {
            var node = host.querySelector('[data-path="' + path + '"]');
            if (node) {
                try { node.focus({ preventScroll: false }); } catch (e) { node.focus(); }
            }
        }

        // A kliensoldali előszűrő ugyanaz, mint az admin validálásáé (a
        // szerver a végső): csak a felvétel-mezőknél használt típusok.
        function validateValue(spec, raw) {
            if (!spec) return "";
            var v = raw == null ? "" : String(raw);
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
            return "";
        }

        // ── Mező-építő (label, input/textarea, hiba + lágy számláló) ────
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
                if (!max) { count.hidden = true; return; }
                var showAt = Math.floor(max * 0.9);
                if (val.length <= showAt) { count.hidden = true; return; }
                count.hidden = false;
                count.textContent = val.length + " / " + max;
                count.classList.toggle("is-over", val.length > max);
            }
            input.addEventListener("input", function () {
                o.commit(input.value);
                touched[o.path] = true;
                applyError(validateValue(o.spec, input.value));
                applyCount(input.value);
                if (o.multiline) autosize(input);
                if (o.after) o.after(input.value);
                onChange();
            });
            applyCount(input.value);
            if (touched[o.path]) applyError(validateValue(o.spec, input.value));
            return { node: wrap, input: input, id: id, err: err };
        }

        // Kétnyelvű pár: bal HU, jobb EN, apró HU/EN címke a mezők fölött, az
        // EN placeholder-e „EN — hiányzik”; ha a HU ki van töltve és az EN
        // üres, a sor jobb felső sarkában accent „EN hiányzik” badge + „HU → EN”
        // másoló gomb (meglévő EN szövegnél előbb inline „Felülírja?” Igen/Mégse).
        function biPair(o) {
            var badge = el("span", { class: "ad-missing", hidden: true, text: "EN hiányzik" });
            var actions = el("span", { class: "ad-bi-actions" });
            var huRef = null, enRef = null;
            var key = slug(o.enPath);
            var copyId = "rec-huen-" + key;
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
                        "data-focus-id": "rec-huen-yes-" + key
                    });
                    var no = el("button", {
                        class: "ad-linkbtn", type: "button", text: "Mégse",
                        "data-focus-id": "rec-huen-no-" + key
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

        // ── Felvétel-lista és szerkesztő ────────────────────────────────
        var items = model.items;
        if (ui.selectedFelvetel && items.indexOf(ui.selectedFelvetel) === -1) {
            ui.selectedFelvetel = null;
            ui.felvetelDetailOpen = false;
        }
        if (!ui.selectedFelvetel && items.length) ui.selectedFelvetel = items[0];

        function felvetelTitleOf(f) {
            if (!f.title || typeof f.title !== "object") f.title = { hu: "", en: "" };
            if (typeof f.title.hu !== "string") f.title.hu = "";
            if (typeof f.title.en !== "string") f.title.en = "";
            return f.title;
        }

        function felvetelStats() {
            var total = 0, done = 0, missing = [];
            items.forEach(function (f, i) {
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

        var root = el("div", { class: "ad-conc ad-rec" });
        var listCol = el("div", { class: "ad-conc-list-col" });
        var detailCol = el("div", { class: "ad-conc-detail" });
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
                !!(ui.felvetelDetailOpen && ui.selectedFelvetel));
        }

        // Mobil: a felső sticky szerkesztő sáv (.m-edit-top) magassága, ha
        // látszik (a /admin/ lapon nincs ilyen → 0).
        function topChromeOffset() {
            var bar = document.querySelector(".m-edit-top");
            if (!bar || !bar.getClientRects().length) return 0;
            var h = bar.getBoundingClientRect().height;
            return h > 0 ? h : 0;
        }
        // Mobil: a lista belső görgetése (a .ad-conc-list-col a görgető)
        // megmarad a részlet-nézetből visszatérve.
        function saveListScroll() {
            if (listCol && listCol.getClientRects().length) ui.felvetelListScroll = listCol.scrollTop;
        }
        function restoreListScroll() {
            if (!listCol || typeof ui.felvetelListScroll !== "number") return;
            listCol.scrollTop = ui.felvetelListScroll;
        }
        function scrollWindowToList() {
            if (!listCol) return;
            var y = listCol.getBoundingClientRect().top + (window.pageYOffset || 0) - topChromeOffset() - 8;
            var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            if (y > maxY) y = 0;   // rövid lap: a lista a lap tetejére kerüljön
            if (y > 0) window.scrollTo(0, y);
            else window.scrollTo(0, 0);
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
            var selected = ui.selectedFelvetel === f;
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
            ui.selectedFelvetel = f;
            ui.felvetelDetailOpen = true;
            if (isNarrow()) saveListScroll();
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="felv-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8 - topChromeOffset();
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
            ui.selectedFelvetel = neighbor;
            if (!neighbor) ui.felvetelDetailOpen = false;
            onChange();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
            if (neighbor) {
                if (ui.felvetelDetailOpen && isNarrow()) {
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
            var f = ui.selectedFelvetel;
            if (!f || items.indexOf(f) === -1) {
                ui.selectedFelvetel = null;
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
                ui.felvetelDetailOpen = false;
                syncMode();
                var narrow = isNarrow();
                var keepScroll = narrow && topChromeOffset() > 0;
                if (keepScroll) {
                    scrollWindowToList();
                    restoreListScroll();
                }
                var i2 = items.indexOf(f);
                if (i2 !== -1 && !focusFocus("felv-row-" + i2, keepScroll)) {
                    window.setTimeout(function () { if (!destroyed) focusFocus("felv-row-" + i2, keepScroll); }, 0);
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
            var rawVideo = videoRaw.has(f) ? videoRaw.get(f) : videoDisplay(f.video || "");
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
                onChange();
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

        function moveFelvetel(idx, delta, source) {
            var j = idx + delta;
            if (j < 0 || j >= items.length) return;
            var tmp = items[idx];
            items[idx] = items[j];
            items[j] = tmp;
            onChange();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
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
            else focusId = j === items.length - 1 ? "felv-up-" + j : "felv-down-" + j;
            focusFocus(focusId);
        }

        function addFelvetel() {
            var f = { video: "", title: { hu: "", en: "" } };
            items.push(f);
            ui.selectedFelvetel = f;
            ui.felvetelDetailOpen = true;
            onChange();
            refreshSummary();
            renderList();
            renderDetail();
            syncMode();
            focusPath("felvetelek.items." + (items.length - 1) + ".video");
        }

        function destroy() {
            if (destroyed) return;
            destroyed = true;
            rowUpdaters = [];
            try { root.replaceChildren(); } catch (e) { /* ignore */ }
        }

        host.replaceChildren(root);
        renderList();
        renderDetail();
        syncMode();
        refreshSummary();

        return {
            root: root,
            destroy: destroy,
            selected: function () { return ui.selectedFelvetel; }
        };
    }

    window.RebiRecordingsEditor = { mount: mount };
})();
