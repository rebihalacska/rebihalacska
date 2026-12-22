"use strict";
// ── Koncert-szerkesztő (mester–részlet, közös modul) ─────────────────────
// Egy helyen él a koncert-lista és a hozzá tartozó szerkesztő: az /admin/
// lap Koncertek füle és a /koncertek/ lap szerkesztő nézete (bejelentkezve,
// inline edit módban) ugyanezt a modult mountolja. A modul nem tud az
// admin state-ről: a koncert-szekciót (`opts.model` = a `koncertek`
// objektum `{ concerts: [...] }`) és a változás-hookot (`opts.onChange`)
// opcióként kapja. A lista/szerkesztő UI-állapotát (kijelölt koncert,
// szűrő, keresés, mobil részlet-nézet) a hívó `opts.ui` objektumában tárolja
// (az /admin/ fülváltás után is megmarad), a mező-validálás
// „megérintett” térképét az `ui.touched`-ben.
//
// Használat:
//   var handle = window.RebiConcertsEditor.mount(host, {
//       model: koncertekSection, ui: state, onChange: markDirty
//   });
//   handle.destroy();
(function () {
    if (window.RebiConcertsEditor) return;

    var MONTHS_SHORT = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.",
        "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];

    // ── Kép-kicsinyítés + feltöltés (a /api/admin/upload-ra, mint a
    //    projektfotónál; slot: project) ────────────────────────────────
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
                } catch (err2) {
                    cleanup();
                    reject(err2);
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

    function uploadImageFile(file) {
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
                    body: JSON.stringify({ data: b64, mime: "image/jpeg", slot: "project" })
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

    function tulipSvg() {
        var NS = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(NS, "svg");
        svg.setAttribute("class", "adm-tulip");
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

    var PHOTO_FOCUS_RE = /^(\d{1,3})% (\d{1,3})%$/;

    function parsePhotoFocus(f) {
        var m = PHOTO_FOCUS_RE.exec(typeof f === "string" ? f.trim() : "");
        if (!m) return { x: 50, y: 20 };
        return { x: Math.min(100, Number(m[1])), y: Math.min(100, Number(m[2])) };
    }

    function mount(host, opts) {
        if (!host) throw new Error("RebiConcertsEditor.mount: host hiányzik");
        opts = opts || {};
        var model = opts.model;
        if (!model || typeof model !== "object") {
            throw new Error("RebiConcertsEditor.mount: model hiányzik");
        }
        if (!Array.isArray(model.concerts)) model.concerts = [];
        var ui = opts.ui || {};
        if (ui.concertFilter === undefined) ui.concertFilter = "all";
        if (typeof ui.concertQuery !== "string") ui.concertQuery = "";
        if (ui.concertDetailOpen === undefined) ui.concertDetailOpen = false;
        if (ui.selectedConcert === undefined) ui.selectedConcert = null;
        var touched = ui.touched || (ui.touched = {});
        var destroyed = false;
        var rowUpdaters = [];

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
        function fid(path) { return "adm-f-" + slug(path); }
        function todayIso() {
            var d = new Date();
            return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
        }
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
        // A kliensoldali előszűrő ugyanaz, mint az admin validálásáé (a
        // szerver a végső): csak a koncert-mezőknél használt típusok.
        function validateValue(spec, raw) {
            if (!spec) return "";
            var v = raw == null ? "" : String(raw);
            if (spec.type === "date") {
                if (!validDate(v)) return "Érvényes dátum szükséges (ÉÉÉÉ-HH-NN).";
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
            return "";
        }
        function autosize(area) {
            if (!area || !area.isConnected) return;
            area.style.height = "auto";
            var h = area.scrollHeight;
            if (h > 0) area.style.height = (h + 2) + "px";
        }
        // Nagyítás (photoZoom): 1–3, 2 tizedes, default 1.
        function normZoom(v) {
            var n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
            if (!isFinite(n)) return 1;
            n = Math.round(n * 100) / 100;
            if (n < 1) n = 1;
            if (n > 3) n = 3;
            return n;
        }
        function formatZoom(z) { return normZoom(z).toFixed(2) + "×"; }
        // A HU|EN textarea-pár azonos magasságú = a nagyobbik természetes
        // (scrollHeight) magassága; bármelyik nő → mindkettő nő.
        function equalizePairHeights(pair) {
            if (!pair) return;
            var areas = pair.querySelectorAll("textarea.adm-area");
            if (areas.length !== 2) return;
            if (!areas[0].isConnected || !areas[1].isConnected) return;
            areas[0].style.height = "auto";
            areas[1].style.height = "auto";
            var h = Math.max(areas[0].scrollHeight, areas[1].scrollHeight);
            if (h <= 0) return;
            areas[0].style.height = (h + 2) + "px";
            areas[1].style.height = (h + 2) + "px";
        }
        function equalizePairs(root) {
            if (!root || !root.querySelectorAll) return;
            var pairs = root.querySelectorAll(".adm-pair");
            for (var i = 0; i < pairs.length; i++) equalizePairHeights(pairs[i]);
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

        // ── URL mező normalizálás: scheme nélküli, domain-szerű → https:// ─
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

        // ── Mező-építő (label, input/textarea, hiba + lágy számláló) ────
        function makeField(o) {
            var id = o.id || fid(o.path);
            var tag = o.multiline ? "textarea" : "input";
            var attrs = { id: id, "data-path": o.path, "data-focus-id": id, class: o.multiline ? "adm-area" : "adm-input" };
            if (!o.multiline) attrs.type = o.type || "text";
            if (o.placeholder) attrs.placeholder = o.placeholder;
            if (o.maxlength) attrs.maxlength = String(o.maxlength);
            if (o.inputmode) attrs.inputmode = o.inputmode;
            if (o.autocomplete) attrs.autocomplete = o.autocomplete;
            attrs.spellcheck = "false";
            var input = el(tag, attrs);
            input.value = o.value == null ? "" : String(o.value);
            if (o.multiline && o.rows) input.rows = o.rows;

            var errId = "adm-e-" + slug(o.path);
            var err = el("p", { class: "adm-err", id: errId });
            input.setAttribute("aria-describedby", errId);
            var count = el("span", { class: "adm-count", "aria-hidden": "true", hidden: true });
            var labelEl = null;
            if (o.labelText) {
                labelEl = el("label", { class: "adm-tag", "for": id },
                    o.srPrefix ? el("span", { class: "sr-only", text: o.srPrefix + " " }) : null,
                    o.labelText);
            }
            var wrap = el("div", { class: "adm-field" }, labelEl, input,
                el("div", { class: "adm-field-foot" }, err, count));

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
                var val = input.value;
                if (o.spec && o.spec.type === "url") {
                    var nv = normalizeUrlInput(val);
                    if (nv !== val) {
                        input.value = nv;
                        val = nv;
                    }
                }
                o.commit(val);
                touched[o.path] = true;
                applyError(validateValue(o.spec, val));
                applyCount(val);
                if (o.multiline) {
                    autosize(input);
                    if (input.closest) equalizePairHeights(input.closest(".adm-pair"));
                }
                if (o.after) o.after(val);
                onChange();
            });
            applyCount(input.value);
            if (touched[o.path]) applyError(validateValue(o.spec, input.value));
            return { node: wrap, input: input, id: id, err: err };
        }

        // Kétnyelvű pár: bal HU, jobb EN, apró HU/EN címke a mezők fölött.
        // A fejlécsor a címkét tartja (ha van); a magassága változatlan.
        function biPair(o) {
            function after() { if (o.after) o.after(); }
            var srLabel = o.srLabel || o.label;
            var huPh = o.huPlaceholder !== undefined ? o.huPlaceholder : o.placeholder;
            var enPh = o.enPlaceholder !== undefined ? o.enPlaceholder : (o.placeholder || "");
            var hu = makeField({
                path: o.huPath, value: o.huValue, commit: o.commitHu, spec: o.huSpec,
                multiline: o.multiline, rows: o.rows, type: o.type,
                maxlength: o.maxlength, placeholder: huPh,
                labelText: "HU", srPrefix: srLabel, after: after
            });
            var en = makeField({
                path: o.enPath, value: o.enValue, commit: o.commitEn, spec: o.enSpec,
                multiline: o.multiline, rows: o.rows, type: o.type,
                maxlength: o.maxlength, placeholder: enPh,
                labelText: "EN", srPrefix: srLabel, after: after
            });
            var node = el("div", { class: "adm-bi" },
                el("div", { class: "adm-bi-head" },
                    o.label ? el("span", { class: "adm-label", text: o.label }) : null),
                el("div", { class: "adm-pair" }, hu.node, en.node));
            return { node: node, hu: hu, en: en, refresh: after };
        }

        // ── Szűrés, csoportosítás, fordítás-összesítő ───────────────────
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
            var arr = model.concerts;
            var q = foldText(ui.concertQuery || "").trim();
            var tokens = q ? q.split(/\s+/) : [];
            var today = todayIso();
            var filter = ui.concertFilter || "all";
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
            if ((ui.concertFilter || "all") === "all") {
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
                { label: "Leírás EN", hu: c.text, en: c.text_en },
                { label: "Jegy link felirata EN", hu: c.linkText, en: c.linkText_en }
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

        // ── Felépítés: bal lista (kereső + szűrő), jobb szerkesztő ──────
        var root = el("div", { class: "adm-conc" });
        var listCol = el("div", { class: "adm-conc-list-col" });
        var detailCol = el("div", { class: "adm-conc-detail" });

        if (ui.selectedConcert && model.concerts.indexOf(ui.selectedConcert) === -1) {
            ui.selectedConcert = null;
            ui.concertDetailOpen = false;
        }

        var searchInput = el("input", {
            class: "adm-input adm-conc-search", type: "search",
            placeholder: "Keresés cím, város, helyszín, mű…",
            "aria-label": "Keresés a koncertek között",
            "data-focus-id": "concert-search", spellcheck: "false", autocomplete: "off"
        });
        searchInput.value = ui.concertQuery || "";
        var segBtns = {};
        var seg = el("div", { class: "adm-seg", role: "group", "aria-label": "Koncertek szűrése" });
        [["upcoming", "Közelgő"], ["past", "Korábbi"], ["all", "Mind"]].forEach(function (f) {
            var b = el("button", {
                class: "adm-seg-btn", type: "button", text: f[1],
                "data-filter": f[0], "data-focus-id": "concert-filter-" + f[0]
            });
            b.addEventListener("click", function () {
                if ((ui.concertFilter || "all") === f[0]) return;
                ui.concertFilter = f[0];
                syncSeg();
                renderList();
            });
            segBtns[f[0]] = b;
            seg.appendChild(b);
        });
        function syncSeg() {
            var cur = ui.concertFilter || "all";
            Object.keys(segBtns).forEach(function (k) {
                segBtns[k].setAttribute("aria-pressed", cur === k ? "true" : "false");
            });
        }
        searchInput.addEventListener("input", function () {
            ui.concertQuery = searchInput.value;
            renderList();
        });
        var addBtn = el("button", {
            class: "adm-add adm-conc-add", type: "button", text: "+ Új koncert",
            "data-focus-id": "concert-add"
        });
        addBtn.addEventListener("click", addConcert);
        var listHost = el("div", { class: "adm-conc-list" });
        listCol.appendChild(el("div", { class: "adm-conc-tools" }, addBtn,
            el("div", { class: "adm-conc-searchwrap" }, searchInput), seg));
        listCol.appendChild(listHost);
        root.appendChild(listCol);
        root.appendChild(detailCol);
        syncSeg();

        function syncMode() {
            root.classList.toggle("is-mobile-detail",
                !!(ui.concertDetailOpen && ui.selectedConcert));
        }

        // Mobil: a felső sticky szerkesztő sáv (.m-edit-top) magassága, ha
        // látszik (a /admin/ lapon nincs ilyen → 0).
        function topChromeOffset() {
            var bar = document.querySelector(".m-edit-top");
            if (!bar || !bar.getClientRects().length) return 0;
            var h = bar.getBoundingClientRect().height;
            return h > 0 ? h : 0;
        }
        // Mobil: a lista belső görgetési pozíciója (a .adm-conc-list-col a
        // görgető) a részlet-nézetbe lépéskor megőrződik, és a „← Vissza a
        // listához” után ugyanoda áll vissza (a display:none különben
        // nullázza).
        function saveListScroll() {
            if (listCol && listCol.getClientRects().length) ui.concertListScroll = listCol.scrollTop;
        }
        function restoreListScroll() {
            if (!listCol || typeof ui.concertListScroll !== "number") return;
            listCol.scrollTop = ui.concertListScroll;
        }
        function scrollWindowToList() {
            if (!listCol) return;
            var y = listCol.getBoundingClientRect().top + (window.pageYOffset || 0) - topChromeOffset() - 8;
            var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            if (y > maxY) y = 0;   // rövid lap: a lista a lap tetejére kerüljön
            if (y > 0) window.scrollTo(0, y);
            else window.scrollTo(0, 0);
        }

        // Törlés gomb két lépésben: „Törlés” → (1. klikk) „Biztos?” accent
        // kitöltött állapot (is-confirm), NEM töröl → (2. klikk) töröl.
        // Bármi más kattintás (a gombon kívül) vagy a detail újrarenderelése
        // visszaállítja „Törlés”-re.
        var delDocListener = null;
        function clearDelDocListener() {
            if (delDocListener) {
                document.removeEventListener("click", delDocListener, true);
                delDocListener = null;
            }
        }

        function renderList() {
            var entries = filteredConcertEntries();
            var groups = groupedConcertEntries(entries);
            // Az első LÁTHATÓ sor (a csoportosított, megjelenített lista teteje)
            // — „Mind” szűrőnél az év szerint csoportosított sorrend első eleme.
            var firstVisible = null;
            for (var gi = 0; gi < groups.length && !firstVisible; gi++) {
                if (groups[gi].items.length) firstVisible = groups[gi].items[0].c;
            }
            // Auto-kiválasztás: ha nincs kiválasztott koncert, vagy a kiválasztott
            // kiesett a látható listából, és van látható sor → az első legyen
            // kiválasztva, így a mezők azonnal a detailben vannak.
            var prevSel = ui.selectedConcert;
            var selVisible = false;
            if (prevSel && model.concerts.indexOf(prevSel) !== -1) {
                for (var si = 0; si < entries.length; si++) {
                    if (entries[si].c === prevSel) { selVisible = true; break; }
                }
            }
            if (!selVisible) {
                ui.selectedConcert = firstVisible;
                if (!ui.selectedConcert) ui.concertDetailOpen = false;
            }
            var selectionChanged = ui.selectedConcert !== prevSel;
            rowUpdaters = [];
            listHost.replaceChildren();
            if (!entries.length) {
                listHost.appendChild(el("div", { class: "adm-empty adm-conc-empty" },
                    el("p", { text: model.concerts.length
                        ? "Nincs a keresésnek vagy a szűrőnek megfelelő koncert."
                        : "Még nincs koncert. Az „+ Új koncert” gombbal vehetsz fel egyet." })));
                if (selectionChanged) { renderDetail(); syncMode(); }
                return;
            }
            groups.forEach(function (g) {
                listHost.appendChild(el("h2", { class: "adm-year" },
                    el("span", { class: "adm-year-num", text: g.year }),
                    el("span", { class: "adm-year-count", text: g.items.length + " koncert" })));
                var ul = el("ul", { class: "adm-conc-ul" });
                g.items.forEach(function (e) { ul.appendChild(concertRow(e.c, e.i)); });
                listHost.appendChild(ul);
            });
            if (selectionChanged) { renderDetail(); syncMode(); }
        }

        function concertRow(c, idx) {
            var selected = ui.selectedConcert === c;
            var meta = el("span", { class: "adm-conc-row-meta" });
            var title = el("span", { class: "adm-conc-row-title" });
            var sub = el("span", { class: "adm-conc-row-sub" });
            var btn = el("button", {
                class: "adm-conc-row", type: "button",
                "data-focus-id": "concert-row-" + idx,
                "aria-current": selected ? "true" : null
            }, meta, title, sub);
            function update() {
                meta.textContent = formatConcertDate(c.date) + ((c.time || "").trim() ? " · " + c.time.trim() : "");
                var t = (c.title || "").trim();
                title.textContent = t || "Cím nélküli koncert";
                title.classList.toggle("is-empty", !t);
                var city = (c.city || "").trim();
                sub.textContent = c.city || "";
                sub.hidden = !city;
            }
            update();
            rowUpdaters.push(update);
            btn.addEventListener("click", function () { selectConcert(c); });
            return el("li", { class: "adm-conc-li" }, btn);
        }

        function selectConcert(c) {
            ui.selectedConcert = c;
            ui.concertDetailOpen = true;
            if (isNarrow()) saveListScroll();
            renderList();
            renderDetail();
            syncMode();
            if (isNarrow()) {
                var back = detailCol.querySelector('[data-focus-id="concert-back"]');
                if (back) {
                    try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); }
                }
                var top = detailCol.getBoundingClientRect().top + (window.pageYOffset || 0) - 8 - topChromeOffset();
                if (top > 0) window.scrollTo(0, top);
            } else {
                focusFocus("concert-row-" + model.concerts.indexOf(c));
            }
        }

        function deleteConcert(c) {
            var arr = model.concerts;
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
            ui.selectedConcert = neighbor && arr.indexOf(neighbor) !== -1 ? neighbor : null;
            if (!ui.selectedConcert) ui.concertDetailOpen = false;
            onChange();
            renderList();
            renderDetail();
            syncMode();
            if (ui.selectedConcert) {
                if (ui.concertDetailOpen && isNarrow()) {
                    var back2 = detailCol.querySelector('[data-focus-id="concert-back"]');
                    if (back2) { try { back2.focus({ preventScroll: true }); } catch (e3) { back2.focus(); } }
                } else {
                    focusFocus("concert-row-" + arr.indexOf(ui.selectedConcert));
                }
            } else {
                focusFocus("concert-add");
            }
        }

        function renderDetail() {
            clearDelDocListener();
            detailCol.replaceChildren();
            var arr = model.concerts;
            var c = ui.selectedConcert;
            if (!c || arr.indexOf(c) === -1) {
                ui.selectedConcert = null;
                detailCol.appendChild(el("div", { class: "adm-conc-placeholder" },
                    el("p", { text: "Válassz koncertet a listából." })));
                return;
            }
            detailCol.appendChild(concertEditor(c, arr.indexOf(c)));
            equalizePairs(detailCol);
        }

        function concertEditor(c, idx) {
            var base = "koncertek." + idx;
            var wrap = el("div", { class: "adm-conc-editor" });

            var backBtn = el("button", {
                class: "adm-linkbtn adm-conc-back", type: "button",
                text: "← Vissza a listához", "data-focus-id": "concert-back"
            });
            backBtn.addEventListener("click", function () {
                ui.concertDetailOpen = false;
                syncMode();
                var narrow = isNarrow();
                var keepScroll = narrow && topChromeOffset() > 0;
                if (keepScroll) {
                    scrollWindowToList();
                    restoreListScroll();
                }
                var i2 = model.concerts.indexOf(c);
                if (i2 !== -1 && !focusFocus("concert-row-" + i2, keepScroll)) {
                    window.setTimeout(function () { if (!destroyed) focusFocus("concert-row-" + i2, keepScroll); }, 0);
                }
            });
            wrap.appendChild(backBtn);

            var headTitle = el("h2", { class: "adm-conc-head-title" });
            var tools = el("div", { class: "adm-conc-head-tools" });
            var delBtn = el("button", {
                class: "adm-linkbtn adm-danger", type: "button", text: "Törlés",
                "aria-label": "Koncert törlése", "data-focus-id": "concert-del"
            });
            var delConfirm = false;
            function resetDel() {
                if (!delConfirm) return;
                delConfirm = false;
                delBtn.classList.remove("is-confirm");
                delBtn.textContent = "Törlés";
                delBtn.setAttribute("aria-label", "Koncert törlése");
            }
            function onDelDocClick(ev) {
                if (!delBtn.isConnected) { clearDelDocListener(); return; }
                if (ev.target !== delBtn && !delBtn.contains(ev.target)) resetDel();
            }
            clearDelDocListener();
            delDocListener = onDelDocClick;
            document.addEventListener("click", onDelDocClick, true);
            delBtn.addEventListener("click", function () {
                if (!delConfirm) {
                    delConfirm = true;
                    delBtn.classList.add("is-confirm");
                    delBtn.textContent = "Biztos?";
                    delBtn.setAttribute("aria-label", "Biztosan törlöd? Kattints újra");
                    return;
                }
                resetDel();
                deleteConcert(c);
            });
            tools.replaceChildren(delBtn);

            var trSummary = el("p", { class: "adm-tr-summary" });

            function refreshHead() {
                var parts = [formatConcertDate(c.date)];
                if ((c.time || "").trim()) parts.push(c.time.trim());
                parts.push((c.title || "").trim() || "Cím nélküli koncert");
                headTitle.textContent = parts.join(" · ");
            }
            function refreshSummary() {
                var st = translationStats(c);
                trSummary.textContent = "Fordítás: " + st.done + " / " + st.total + " mező kész" +
                    (st.missing.length ? " · " + st.missing.length + " hiányzik" : "");
            }
            function notifyChange() {
                refreshHead();
                refreshSummary();
                rowUpdaters.forEach(function (fn) { fn(); });
            }
            refreshHead();
            refreshSummary();

            wrap.appendChild(el("div", { class: "adm-conc-head" },
                el("div", { class: "adm-conc-head-main" }, headTitle),
                tools));
            wrap.appendChild(el("div", { class: "adm-tr" }, trSummary));

            function secBlock(title) {
                return el("section", { class: "adm-sec" },
                    el("h3", { class: "adm-sec-title", text: title }));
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
            secBase.appendChild(el("div", { class: "adm-cgrid2" }, dateField.node, timeField.node));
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
            secBase.appendChild(biPair({
                label: "Jegy link felirata",
                huPath: base + ".linkText", enPath: base + ".linkText_en",
                huValue: c.linkText || "", enValue: c.linkText_en || "",
                commitHu: function (v) { c.linkText = v; },
                commitEn: function (v) { c.linkText_en = v; },
                huSpec: { max: 300 }, enSpec: { max: 300 },
                maxlength: 300, huPlaceholder: "Jegyek", enPlaceholder: "Tickets",
                after: notifyChange
            }).node);
            secBase.appendChild(el("p", { class: "adm-help adm-conc-linkhelp",
                text: "Ha üres, a koncert-panel a beépített „Jegyek” / „Tickets” szöveget használja." }));
            wrap.appendChild(secBase);

            // 2. Program
            var secProg = secBlock("Program");
            var progHost = el("div", { class: "adm-cprog" });
            secProg.appendChild(progHost);
            wrap.appendChild(secProg);
            function rebuildProgramme(focus) {
                var prog = Array.isArray(c.programme) ? c.programme : (c.programme = []);
                var list = el("div", { class: "adm-cprog-list" });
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
                        class: "adm-linkbtn adm-danger adm-cprog-del", type: "button",
                        text: "Törlés", "aria-label": (j + 1) + ". mű törlése",
                        "data-focus-id": "concert-prog-del-" + j
                    });
                    rm.addEventListener("click", function () {
                        prog.splice(j, 1);
                        onChange();
                        refreshSummary();
                        rebuildProgramme("concert-prog-add");
                    });
                    list.appendChild(el("div", { class: "adm-cprog-item" },
                        el("div", { class: "adm-cprog-grid" }, compo.node, work.node), rm));
                });
                var addProg = el("button", {
                    class: "adm-linkbtn adm-cprog-addbtn", type: "button", text: "+ Mű",
                    "data-focus-id": "concert-prog-add"
                });
                addProg.addEventListener("click", function () {
                    prog.push({ composer: "", composer_en: "", work: "", work_en: "" });
                    onChange();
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

            // 4. Kép (photo + photoFocus): bélyegkép, feltöltés/Csere/Törlés,
            //    húzás a fókuszhoz (a nyilvános .cal-panel object-position-je).
            var secPhoto = secBlock("Kép");
            var photoPreview = el("div", { class: "adm-conc-photo" });
            var photoMsg = el("p", { class: "adm-conc-photo-msg", role: "status", "aria-live": "polite" });
            var photoOut = el("span", { class: "adm-conc-photo-focusout" });
            var photoFile = el("input", {
                type: "file", accept: "image/*", class: "adm-conc-photo-file",
                "aria-label": "Koncert kép kiválasztása", hidden: true
            });
            var photoUploadBtn = el("button", {
                class: "adm-btn adm-conc-photo-upload", type: "button", text: "Kép feltöltése",
                "data-focus-id": "concert-photo-upload"
            });
            var photoRemoveBtn = el("button", {
                class: "adm-linkbtn adm-danger", type: "button", text: "Kép törlése",
                "data-focus-id": "concert-photo-remove"
            });
            var photoZoomInput = el("input", {
                type: "range", min: "1", max: "3", step: "0.01",
                class: "adm-proj-zoom adm-conc-zoom", "aria-label": "Nagyítás",
                "data-focus-id": "concert-photo-zoom"
            });
            var photoZoomOut = el("span", { class: "adm-proj-focusout adm-conc-zoomout" });
            var photoZoomWrap = el("div", { class: "adm-proj-focus adm-conc-zoomwrap" },
                el("div", { class: "adm-proj-focusrow" },
                    el("span", { class: "adm-proj-focuslabel", text: "Nagyítás" }),
                    photoZoomInput, photoZoomOut));

            function photoFocusString() {
                var f = parsePhotoFocus(c.photoFocus);
                return f.x + "% " + f.y + "%";
            }
            function setPhotoMsg(text, isError) {
                photoMsg.textContent = text || "";
                photoMsg.classList.toggle("is-error", !!isError && !!text);
                photoMsg.classList.toggle("is-ok", !isError && !!text);
            }
            function applyPreviewZoom(img) {
                if (!img) return;
                var z = normZoom(c.photoZoom);
                if (z > 1) {
                    img.style.transform = "scale(" + z + ")";
                    img.style.transformOrigin = photoFocusString();
                } else {
                    img.style.removeProperty("transform");
                    img.style.removeProperty("transform-origin");
                }
            }
            function refreshPhotoUI() {
                var src = typeof c.photo === "string" ? c.photo.trim() : "";
                var fstr = photoFocusString();
                var z = normZoom(c.photoZoom);
                photoOut.textContent = fstr;
                photoZoomInput.value = String(z);
                photoZoomOut.textContent = formatZoom(z);
                photoZoomInput.disabled = !src;
                photoZoomWrap.hidden = !src;
                photoUploadBtn.textContent = src ? "Csere" : "Kép feltöltése";
                photoRemoveBtn.hidden = !src;
                photoPreview.classList.toggle("has-photo", !!src);
                if (src) {
                    var img = photoPreview.querySelector("img");
                    if (!img) {
                        photoPreview.replaceChildren();
                        img = document.createElement("img");
                        img.setAttribute("alt", "Koncert kép előnézete");
                        img.setAttribute("decoding", "async");
                        img.draggable = false;
                        photoPreview.appendChild(img);
                    }
                    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
                    img.style.objectFit = "cover";
                    img.style.objectPosition = fstr;
                    applyPreviewZoom(img);
                } else if (!photoPreview.querySelector("svg") || photoPreview.querySelector("img")) {
                    photoPreview.replaceChildren(tulipSvg());
                }
            }
            // Húzás a bélyegképen → photoFocus „X% Y%" (clamp 0..100).
            var photoDrag = null;
            photoPreview.addEventListener("dragstart", function (ev) { ev.preventDefault(); });
            photoPreview.addEventListener("pointerdown", function (ev) {
                if (!photoPreview.classList.contains("has-photo")) return;
                if (ev.button > 0) return;
                var img = photoPreview.querySelector("img");
                if (!img) return;
                var r = photoPreview.getBoundingClientRect();
                if (!r.width || !r.height) return;
                var f = parsePhotoFocus(c.photoFocus);
                ev.preventDefault();
                photoDrag = {
                    id: ev.pointerId, x: ev.clientX, y: ev.clientY,
                    fx: f.x, fy: f.y, w: r.width, h: r.height
                };
                try { photoPreview.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
                photoPreview.classList.add("is-dragging");
            });
            photoPreview.addEventListener("pointermove", function (ev) {
                if (!photoDrag) return;
                if (photoDrag.id !== undefined && ev.pointerId !== undefined && ev.pointerId !== photoDrag.id) return;
                var nx = photoDrag.fx - ((ev.clientX - photoDrag.x) / photoDrag.w) * 100;
                var ny = photoDrag.fy - ((ev.clientY - photoDrag.y) / photoDrag.h) * 100;
                nx = Math.max(0, Math.min(100, nx));
                ny = Math.max(0, Math.min(100, ny));
                c.photoFocus = Math.round(nx) + "% " + Math.round(ny) + "%";
                var img = photoPreview.querySelector("img");
                if (img) img.style.objectPosition = photoFocusString();
                applyPreviewZoom(img);
                photoOut.textContent = photoFocusString();
            });
            function endPhotoDrag(ev) {
                if (!photoDrag) return;
                if (ev && ev.pointerId !== undefined && photoDrag.id !== undefined && ev.pointerId !== photoDrag.id) return;
                photoDrag = null;
                photoPreview.classList.remove("is-dragging");
                notifyChange();
                onChange();
            }
            photoPreview.addEventListener("pointerup", endPhotoDrag);
            photoPreview.addEventListener("pointercancel", endPhotoDrag);

            photoUploadBtn.addEventListener("click", function () {
                try { photoFile.click(); } catch (e) { /* ignore */ }
            });
            photoFile.addEventListener("change", function () {
                var file = photoFile.files && photoFile.files[0];
                if (!file) return;
                photoUploadBtn.disabled = true;
                setPhotoMsg("Feltöltés…", false);
                uploadImageFile(file).then(function (path) {
                    c.photo = path;
                    if (!PHOTO_FOCUS_RE.test(typeof c.photoFocus === "string" ? c.photoFocus.trim() : "")) {
                        c.photoFocus = "50% 20%";
                    }
                    refreshPhotoUI();
                    notifyChange();
                    onChange();
                    setPhotoMsg("Kép feltöltve.", false);
                }).catch(function (err) {
                    setPhotoMsg(uploadErrorMessage(err), true);
                }).then(function () {
                    photoUploadBtn.disabled = false;
                    photoFile.value = "";
                });
            });
            photoRemoveBtn.addEventListener("click", function () {
                c.photo = "";
                c.photoFocus = "";
                refreshPhotoUI();
                notifyChange();
                onChange();
                setPhotoMsg("Kép törölve.", false);
                focusFocus("concert-photo-upload");
            });
            photoZoomInput.addEventListener("input", function () {
                c.photoZoom = normZoom(parseFloat(photoZoomInput.value));
                photoZoomOut.textContent = formatZoom(c.photoZoom);
                applyPreviewZoom(photoPreview.querySelector("img"));
                notifyChange();
                onChange();
            });

            var photoActions = el("div", { class: "adm-conc-photo-actions" },
                photoUploadBtn, photoRemoveBtn,
                el("span", { class: "adm-conc-photo-focusread" },
                    el("span", { class: "adm-conc-photo-focuslabel", text: "Fókusz" }), photoOut),
                photoFile);
            var photoHelp = el("p", { class: "adm-help adm-conc-photo-help",
                text: "A fókuszt a bélyegképen húzással állíthatod (X% Y%); a nagyítás a csúszkával állítható." });
            refreshPhotoUI();
            secPhoto.appendChild(photoPreview);
            secPhoto.appendChild(photoActions);
            secPhoto.appendChild(photoZoomWrap);
            secPhoto.appendChild(photoHelp);
            secPhoto.appendChild(photoMsg);
            wrap.appendChild(secPhoto);
            return wrap;
        }

        function addConcert() {
            var arr = model.concerts;
            var c = {
                date: todayIso(), time: "", title: "", title_en: "", city: "", city_en: "",
                place: "", place_en: "", ticketUrl: "", linkText: "", linkText_en: "",
                collaborators: "", collaborators_en: "",
                text: "", text_en: "", programme: [], photo: "", photoFocus: "", photoZoom: 1
            };
            arr.push(c);
            ui.selectedConcert = c;
            ui.concertDetailOpen = true;
            ui.concertFilter = "upcoming";
            ui.concertQuery = "";
            searchInput.value = "";
            syncSeg();
            onChange();
            renderList();
            renderDetail();
            syncMode();
            focusPath("koncertek." + (arr.length - 1) + ".date");
        }

        function destroy() {
            if (destroyed) return;
            destroyed = true;
            clearDelDocListener();
            rowUpdaters = [];
            try { root.replaceChildren(); } catch (e) { /* ignore */ }
        }

        host.replaceChildren(root);
        renderList();
        renderDetail();
        syncMode();

        return {
            root: root,
            destroy: destroy,
            selected: function () { return ui.selectedConcert; }
        };
    }

    window.RebiConcertsEditor = { mount: mount };
})();
