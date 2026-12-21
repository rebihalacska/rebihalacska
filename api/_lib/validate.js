"use strict";

// Szerveroldali tartalom-validálás a /api/admin/publish végponthoz.
// Csak a whitelistelt fájlok írhatók (content/*.json + concerts.json),
// a kimenet normalizált (csak az ismert mezők), és minden fájl ≤ 200 KB.

const MAX_FILE_BYTES = 200 * 1024;

const FILES = {
    altalanos: "content/altalanos.json",
    projektek: "content/projektek.json",
    elerhetoseg: "content/elerhetoseg.json",
    felvetelek: "content/felvetelek.json",
    eletrajz: "content/eletrajz.json",
    koncertek: "concerts.json",
    theme: "content/theme.json",
};

const LIMITS = {
    title: 120,
    sub: 120,
    desc: 3000,
    text: 3000,
    long: 3000,
    url: 400,
    email: 200,
    phone: 60,
    member: 200,
    shortText: 300, // city, place, collaborators, composer, work
    short: 200,
    photo: 400,
    photoFocus: 40,
    time: 10,
    listMax: 500,
    membersMax: 100,
    programmeMax: 100,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const URL_RE = /^https?:\/\/\S+$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
}

function fail(field, message) {
    return { ok: false, field: field, message: message };
}

function checkString(v, field, max, opts) {
    opts = opts || {};
    if (typeof v !== "string") return fail(field, "Szöveg szükséges.");
    if (opts.required && v.trim().length === 0) return fail(field, "Ez a mező nem lehet üres.");
    if (v.length > max) return fail(field, "Túl hosszú szöveg (legfeljebb " + max + " karakter).");
    return { ok: true, value: v };
}

function checkUrl(v, field, opts) {
    opts = opts || {};
    const s = checkString(v, field, LIMITS.url, opts);
    if (!s.ok) return s;
    if (s.value === "" && !opts.required) return s;
    if (!URL_RE.test(s.value)) return fail(field, "Érvénytelen URL (http:// vagy https:// szükséges).");
    return s;
}

function validDate(s) {
    if (!DATE_RE.test(s)) return false;
    const y = Number(s.slice(0, 4));
    const m = Number(s.slice(5, 7));
    const d = Number(s.slice(8, 10));
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function checkFree(v, field, depth) {
    if (depth > 6) return fail(field, "Túl mély szerkezet.");
    if (v === null || typeof v === "boolean" || typeof v === "number") return null;
    if (typeof v === "string") {
        if (v.length > LIMITS.long) return fail(field, "Túl hosszú szöveg (legfeljebb " + LIMITS.long + " karakter).");
        return null;
    }
    if (Array.isArray(v)) {
        if (v.length > LIMITS.listMax) return fail(field, "Túl sok elem a listában.");
        for (let i = 0; i < v.length; i++) {
            const e = checkFree(v[i], field + "[" + i + "]", depth + 1);
            if (e) return e;
        }
        return null;
    }
    if (isPlainObject(v)) {
        const keys = Object.keys(v);
        if (keys.length > 100) return fail(field, "Túl sok mező.");
        for (const k of keys) {
            if (k === "__proto__" || k === "constructor" || k === "prototype") {
                return fail(field, "Érvénytelen mezőnév.");
            }
            if (k.length > 100) return fail(field, "Túl hosszú mezőnév.");
            const e = checkFree(v[k], field + "." + k, depth + 1);
            if (e) return e;
        }
        return null;
    }
    return fail(field, "Érvénytelen érték.");
}

// A főoldal hero képe (Card 2). Régi fájl (hero nélkül) is érvényes: a hiányzó
// hero (vagy annak hiányzó mezője) az alapértékkel töltődik.
const DEFAULT_HERO = {
    src: "/assets/photos/0328.jpg",
    focus: "50% 0%",
    alt: { hu: "Pethő Rebeka fuvolával", en: "Pethő Rebeka with her flute" },
};
const HERO_PATH_RE = /^\/(?!\/)(?!.*\.\.)\S*$/;
const HERO_URL_RE = /^https:\/\/\S+$/i;
const HERO_FOCUS_RE = /^(\d{1,3})% (\d{1,3})%$/;
const HERO_ALT_MAX = 200;

function defaultHero() {
    return { src: DEFAULT_HERO.src, focus: DEFAULT_HERO.focus, alt: { hu: DEFAULT_HERO.alt.hu, en: DEFAULT_HERO.alt.en } };
}

function validateHero(v) {
    const field = "altalanos.hero";
    if (v === undefined || v === null) return { ok: true, value: defaultHero() };
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    const hero = defaultHero();

    if (v.src !== undefined) {
        if (typeof v.src !== "string") return fail(field + ".src", "Szöveg szükséges.");
        if (v.src.length > LIMITS.photo) {
            return fail(field + ".src", "Túl hosszú útvonal (legfeljebb " + LIMITS.photo + " karakter).");
        }
        if (!HERO_PATH_RE.test(v.src) && !HERO_URL_RE.test(v.src)) {
            return fail(field + ".src", "Érvénytelen képútvonal (/… vagy https://… szükséges).");
        }
        hero.src = v.src;
    }

    if (v.focus !== undefined) {
        if (typeof v.focus !== "string") return fail(field + ".focus", "Szöveg szükséges.");
        const m = HERO_FOCUS_RE.exec(v.focus.trim());
        if (!m) return fail(field + ".focus", "Érvénytelen fókuszpont (pl. 50% 0%).");
        const fx = Number(m[1]);
        const fy = Number(m[2]);
        if (fx > 100 || fy > 100) return fail(field + ".focus", "A fókuszpont 0–100% között lehet.");
        hero.focus = fx + "% " + fy + "%";
    }

    if (v.alt !== undefined && v.alt !== null) {
        if (!isPlainObject(v.alt)) return fail(field + ".alt", "Objektum szükséges.");
        for (const k of Object.keys(v.alt)) {
            if (k !== "hu" && k !== "en") {
                return fail(field + ".alt." + String(k).slice(0, 40), "Ismeretlen mező.");
            }
        }
        if (v.alt.hu !== undefined) {
            const hu = checkString(v.alt.hu, field + ".alt.hu", HERO_ALT_MAX);
            if (!hu.ok) return hu;
            hero.alt.hu = hu.value;
        }
        if (v.alt.en !== undefined) {
            const en = checkString(v.alt.en, field + ".alt.en", HERO_ALT_MAX);
            if (!en.ok) return en;
            hero.alt.en = en.value;
        }
    }

    return { ok: true, value: hero };
}

function validateAltalanos(v) {
    const field = "altalanos";
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    if (!isPlainObject(v.intro)) return fail("altalanos.intro", "Objektum szükséges.");
    const hu = checkString(v.intro.hu, "altalanos.intro.hu", LIMITS.long, { required: true });
    if (!hu.ok) return hu;
    const en = checkString(v.intro.en, "altalanos.intro.en", LIMITS.long);
    if (!en.ok) return en;
    const hero = validateHero(v.hero);
    if (!hero.ok) return hero;
    return { ok: true, value: { intro: { hu: hu.value, en: en.value }, hero: hero.value } };
}

function validateProjektek(v) {
    if (!Array.isArray(v)) return fail("projektek", "Lista szükséges.");
    if (v.length > 100) return fail("projektek", "Túl sok projekt (legfeljebb 100).");
    const out = [];
    for (let i = 0; i < v.length; i++) {
        const base = "projektek[" + i + "]";
        const p = v[i];
        if (!isPlainObject(p)) return fail(base, "Objektum szükséges.");
        const title = checkString(p.title, base + ".title", LIMITS.title, { required: true });
        if (!title.ok) return title;
        if (typeof p.sub !== "string") return fail(base + ".sub", "Szöveg szükséges.");
        const sub = checkString(p.sub, base + ".sub", LIMITS.sub);
        if (!sub.ok) return sub;
        const desc = checkString(p.desc, base + ".desc", LIMITS.desc);
        if (!desc.ok) return desc;
        if (!Array.isArray(p.members)) return fail(base + ".members", "Lista szükséges.");
        if (p.members.length > LIMITS.membersMax) return fail(base + ".members", "Túl sok tag.");
        const members = [];
        for (let k = 0; k < p.members.length; k++) {
            const m = checkString(p.members[k], base + ".members[" + k + "]", LIMITS.member, { required: true });
            if (!m.ok) return m;
            members.push(m.value);
        }
        out.push({ title: title.value, sub: sub.value, desc: desc.value, members: members });
    }
    return { ok: true, value: out };
}

function validateElerhetoseg(v) {
    const field = "elerhetoseg";
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    const email = checkString(v.email, "elerhetoseg.email", LIMITS.email, { required: true });
    if (!email.ok) return email;
    if (!EMAIL_RE.test(email.value)) return fail("elerhetoseg.email", "Érvénytelen e-mail cím.");
    const phone = checkString(v.phone, "elerhetoseg.phone", LIMITS.phone, { required: true });
    if (!phone.ok) return phone;
    if (!/^[0-9+()\-./\s]+$/.test(phone.value) || phone.value.replace(/\D/g, "").length < 6) {
        return fail("elerhetoseg.phone", "Érvénytelen telefonszám.");
    }
    const instagram = checkUrl(v.instagram, "elerhetoseg.instagram");
    if (!instagram.ok) return instagram;
    const facebook = checkUrl(v.facebook, "elerhetoseg.facebook");
    if (!facebook.ok) return facebook;
    return {
        ok: true,
        value: { email: email.value, phone: phone.value, instagram: instagram.value, facebook: facebook.value },
    };
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const FELVETELEK_MAX = 100;
const FELVETEL_TITLE_MAX = 160;

function validateFelvetelek(v) {
    const field = "felvetelek";
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    if (!Array.isArray(v.items)) return fail(field + ".items", "Lista szükséges.");
    if (v.items.length > FELVETELEK_MAX) {
        return fail(field + ".items", "Túl sok felvétel (legfeljebb " + FELVETELEK_MAX + ").");
    }
    const out = [];
    for (let i = 0; i < v.items.length; i++) {
        const base = field + ".items[" + i + "]";
        const item = v.items[i];
        if (!isPlainObject(item)) return fail(base, "Objektum szükséges.");
        const keys = Object.keys(item);
        for (const k of keys) {
            if (k !== "video" && k !== "title") {
                return fail(base + "." + String(k).slice(0, 40), "Ismeretlen mező.");
            }
        }
        if (typeof item.video !== "string") return fail(base + ".video", "Szöveg szükséges.");
        if (item.video.length === 0) return fail(base + ".video", "Ez a mező nem lehet üres.");
        if (!VIDEO_ID_RE.test(item.video)) {
            return fail(base + ".video", "Érvénytelen YouTube-azonosító (11 karakter: betű, szám, - vagy _).");
        }
        if (!isPlainObject(item.title)) return fail(base + ".title", "Objektum szükséges.");
        for (const k of Object.keys(item.title)) {
            if (k !== "hu" && k !== "en") {
                return fail(base + ".title." + String(k).slice(0, 40), "Ismeretlen mező.");
            }
        }
        const hu = checkString(item.title.hu, base + ".title.hu", FELVETEL_TITLE_MAX, { required: true });
        if (!hu.ok) return hu;
        const enRaw = item.title.en === undefined ? "" : item.title.en;
        const en = checkString(enRaw, base + ".title.en", FELVETEL_TITLE_MAX);
        if (!en.ok) return en;
        out.push({ video: item.video, title: { hu: hu.value, en: en.value } });
    }
    return { ok: true, value: { items: out } };
}

function validateEmptyList(v, field) {
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    if (!Array.isArray(v.items)) return fail(field + ".items", "Lista szükséges.");
    if (v.items.length > LIMITS.listMax) return fail(field + ".items", "Túl sok elem.");
    for (let i = 0; i < v.items.length; i++) {
        const e = checkFree(v.items[i], field + ".items[" + i + "]", 0);
        if (e) return e;
    }
    return { ok: true, value: { items: v.items } };
}

const CONCERT_STRINGS = [
    ["title", LIMITS.title, { required: true }],
    ["title_en", LIMITS.title, {}],
    ["collaborators", LIMITS.shortText, {}],
    ["collaborators_en", LIMITS.shortText, {}],
    ["city", LIMITS.shortText, {}],
    ["city_en", LIMITS.shortText, {}],
    ["place", LIMITS.shortText, {}],
    ["place_en", LIMITS.shortText, {}],
    ["text", LIMITS.text, {}],
    ["text_en", LIMITS.text, {}],
    ["photo", LIMITS.photo, {}],
    ["photoFocus", LIMITS.photoFocus, {}],
];

function validateConcert(c, base) {
    if (!isPlainObject(c)) return fail(base, "Objektum szükséges.");
    const out = {};
    if (typeof c.date !== "string" || !validDate(c.date)) {
        return fail(base + ".date", "Érvényes dátum szükséges (ÉÉÉÉ-HH-NN).");
    }
    out.date = c.date;
    if (c.time !== undefined) {
        const t = checkString(c.time, base + ".time", LIMITS.time);
        if (!t.ok) return t;
        if (t.value !== "" && !TIME_RE.test(t.value)) {
            return fail(base + ".time", "Érvényes időpont szükséges (ÓÓ:PP).");
        }
        out.time = t.value;
    }
    for (const [key, cap, opts] of CONCERT_STRINGS) {
        if (c[key] === undefined) {
            if (opts.required) return fail(base + "." + key, "Ez a mező nem lehet üres.");
            continue;
        }
        const r = checkString(c[key], base + "." + key, cap, opts);
        if (!r.ok) return r;
        out[key] = r.value;
    }
    if (c.ticketUrl !== undefined) {
        const u = checkUrl(c.ticketUrl, base + ".ticketUrl");
        if (!u.ok) return u;
        out.ticketUrl = u.value;
    }
    if (c.programme !== undefined) {
        if (!Array.isArray(c.programme)) return fail(base + ".programme", "Lista szükséges.");
        if (c.programme.length > LIMITS.programmeMax) return fail(base + ".programme", "Túl sok műsorszám.");
        const prog = [];
        for (let i = 0; i < c.programme.length; i++) {
            const pb = base + ".programme[" + i + "]";
            const p = c.programme[i];
            if (!isPlainObject(p)) return fail(pb, "Objektum szükséges.");
            const item = {};
            for (const key of ["composer", "composer_en", "work", "work_en"]) {
                if (p[key] === undefined) continue;
                const r = checkString(p[key], pb + "." + key, LIMITS.shortText);
                if (!r.ok) return r;
                item[key] = r.value;
            }
            prog.push(item);
        }
        out.programme = prog;
    }
    if (c.demo !== undefined) {
        if (typeof c.demo !== "boolean") return fail(base + ".demo", "Logikai érték szükséges.");
        out.demo = c.demo;
    }
    return { ok: true, value: out };
}

function validateKoncertek(v) {
    if (!isPlainObject(v)) return fail("koncertek", "Objektum szükséges.");
    if (!Array.isArray(v.concerts)) return fail("koncertek.concerts", "Lista szükséges.");
    if (v.concerts.length > LIMITS.listMax) return fail("koncertek.concerts", "Túl sok koncert.");
    const out = {};
    if (v.demo !== undefined) {
        if (typeof v.demo !== "boolean") return fail("koncertek.demo", "Logikai érték szükséges.");
        out.demo = v.demo;
    }
    const concerts = [];
    for (let i = 0; i < v.concerts.length; i++) {
        const r = validateConcert(v.concerts[i], "koncertek.concerts[" + i + "]");
        if (!r.ok) return r;
        concerts.push(r.value);
    }
    out.concerts = concerts;
    return { ok: true, value: out };
}

// Téma-modell (content/theme.json): 6 betűcsalád whitelist + 6 hex szín.
// Kontraszt-őr: a tinta (ink) és a háttér (bg) aránya legalább 4.5:1 (WCAG AA).
const THEME_FONTS = ["librebaskerville", "ebgaramond", "newsreader", "spectral", "literata", "lora"];
const THEME_COLORS = ["bg", "dim", "ink", "ink2", "rule", "accent"];
const THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const MIN_CONTRAST = 4.5;

function hexLuminance(hex) {
    const channels = [1, 3, 5].map(function (i) {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(hexA, hexB) {
    const a = hexLuminance(hexA);
    const b = hexLuminance(hexB);
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    return (hi + 0.05) / (lo + 0.05);
}

function validateTheme(v) {
    const field = "theme";
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    if (typeof v.font !== "string" || THEME_FONTS.indexOf(v.font) === -1) {
        return fail(field + ".font", "Érvénytelen betűcsalád.");
    }
    if (!isPlainObject(v.colors)) return fail(field + ".colors", "Objektum szükséges.");
    // Ismeretlen színkulcs eldobva; mind a 6 ismert kulcs kötelező érvényes hex.
    const colors = {};
    for (const k of THEME_COLORS) {
        const c = v.colors[k];
        if (typeof c !== "string" || !THEME_HEX_RE.test(c)) {
            return fail(field + ".colors." + k, "Érvénytelen szín (pl. #f4eddf).");
        }
        colors[k] = c.toLowerCase();
    }
    if (contrastRatio(colors.ink, colors.bg) < MIN_CONTRAST) {
        return fail(field + ".colors." + "ink", "A tinta és a háttér kontrasztja 4.5:1 alatt van.");
    }
    return { ok: true, value: { font: v.font, colors: colors } };
}

const VALIDATORS = {
    altalanos: validateAltalanos,
    projektek: validateProjektek,
    elerhetoseg: validateElerhetoseg,
    felvetelek: validateFelvetelek,
    eletrajz: function (v) { return validateEmptyList(v, "eletrajz"); },
    koncertek: validateKoncertek,
    theme: validateTheme,
};

// Bemenet: a publish body `content` mezője. Kimenet: {ok:true, files:[{name,path,text}]}
function validateContent(content) {
    if (!isPlainObject(content)) return fail("content", "Hiányzó tartalom.");
    const keys = Object.keys(content);
    if (!keys.length) return fail("content", "Nincs közzéteendő tartalom.");
    for (const key of keys) {
        if (!Object.prototype.hasOwnProperty.call(FILES, key)) {
            return fail(String(key), "Ismeretlen fájlnév: " + String(key).slice(0, 80));
        }
        if (key.indexOf("/") !== -1 || key.indexOf("\\") !== -1 || key.indexOf("..") !== -1) {
            return fail(String(key), "Érvénytelen fájlnév.");
        }
    }
    const files = [];
    for (const key of keys) {
        const r = VALIDATORS[key](content[key]);
        if (!r.ok) return r;
        const text = JSON.stringify(r.value, null, 2) + "\n";
        if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) {
            return fail(key, "A fájl túl nagy (legfeljebb 200 KB).");
        }
        files.push({ name: key, path: FILES[key], text: text });
    }
    return { ok: true, files: files };
}

module.exports = {
    MAX_FILE_BYTES,
    FILES,
    LIMITS,
    DEFAULT_HERO,
    THEME_FONTS,
    THEME_COLORS,
    MIN_CONTRAST,
    contrastRatio,
    validateContent,
    validateHero,
    validateAltalanos,
    validateProjektek,
    validateElerhetoseg,
    validateFelvetelek,
    validateKoncertek,
    validateTheme,
};
