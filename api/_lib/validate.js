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
    zoom: 1,
    alt: { hu: "Pethő Rebeka fuvolával", en: "Pethő Rebeka with her flute" },
};
const HERO_PATH_RE = /^\/(?!\/)(?!.*\.\.)\S*$/;
const HERO_URL_RE = /^https:\/\/\S+$/i;
const HERO_FOCUS_RE = /^(\d{1,3})% (\d{1,3})%$/;
const HERO_ALT_MAX = 200;
// Nagyítás: szám 1–3 között, 2 tizedesre kerekítve; hiányzó → 1.
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_DEFAULT = 1;

function checkZoom(v, field, fallback) {
    if (v === undefined || v === null) return { ok: true, value: fallback };
    if (typeof v !== "number" || !Number.isFinite(v)) return fail(field, "Szám szükséges.");
    const z = Math.round(v * 100) / 100;
    if (z < ZOOM_MIN || z > ZOOM_MAX) return fail(field, "A nagyítás 1 és 3 között lehet.");
    return { ok: true, value: z };
}

function defaultHero() {
    return {
        src: DEFAULT_HERO.src, focus: DEFAULT_HERO.focus, zoom: DEFAULT_HERO.zoom,
        alt: { hu: DEFAULT_HERO.alt.hu, en: DEFAULT_HERO.alt.en },
    };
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

    if (v.zoom !== undefined) {
        const zoom = checkZoom(v.zoom, field + ".zoom", ZOOM_DEFAULT);
        if (!zoom.ok) return zoom;
        hero.zoom = zoom.value;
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

const PROJECT_PHOTO_PATH_RE = /^\/(?!\/)(?!.*\.\.)\S*$/;
const PROJECT_PHOTO_URL_RE = /^https?:\/\/\S+$/i;
const PROJECT_FOCUS_RE = /^(\d{1,3})% (\d{1,3})%$/;
const PROJECT_DEFAULT_FOCUS = "50% 20%";

// Projekt kép útvonala: üres, /… (nem //, nem ..), vagy http(s)://…; max 400 karakter.
function checkProjectPhoto(v, field) {
    if (v === undefined || v === null) return { ok: true, value: "" };
    if (typeof v !== "string") return fail(field, "Szöveg szükséges.");
    const s = v.trim();
    if (s === "") return { ok: true, value: "" };
    if (s.length > LIMITS.photo) {
        return fail(field, "Túl hosszú útvonal (legfeljebb " + LIMITS.photo + " karakter).");
    }
    if (!PROJECT_PHOTO_PATH_RE.test(s) && !PROJECT_PHOTO_URL_RE.test(s)) {
        return fail(field, "Érvénytelen képútvonal (/… vagy https://… szükséges).");
    }
    return { ok: true, value: s };
}

// Fókuszpont: "X% Y%", X és Y 0–100 között; hiányzó → alapérték.
function checkProjectFocus(v, field) {
    if (v === undefined || v === null) return { ok: true, value: PROJECT_DEFAULT_FOCUS };
    if (typeof v !== "string") return fail(field, "Szöveg szükséges.");
    const m = PROJECT_FOCUS_RE.exec(v.trim());
    if (!m) return fail(field, "Érvénytelen fókuszpont (pl. 50% 20%).");
    const fx = Number(m[1]);
    const fy = Number(m[2]);
    if (fx > 100 || fy > 100) return fail(field, "A fókuszpont 0–100% között lehet.");
    return { ok: true, value: fx + "% " + fy + "%" };
}

// Projekt kép nagyítása: ugyanaz a szabály, mint a hero.zoom (1–3, 2 tizedes, default 1).
function checkProjectZoom(v, field) {
    return checkZoom(v, field, ZOOM_DEFAULT);
}

function checkProjectMembers(v, field) {
    if (v === undefined || v === null) return { ok: true, value: [] };
    if (!Array.isArray(v)) return fail(field, "Lista szükséges.");
    if (v.length > LIMITS.membersMax) return fail(field, "Túl sok tag.");
    const out = [];
    for (let k = 0; k < v.length; k++) {
        const m = checkString(v[k], field + "[" + k + "]", LIMITS.member, { required: true });
        if (!m.ok) return m;
        out.push(m.value);
    }
    return { ok: true, value: out };
}

function checkProjectText(v, field, max, opts) {
    if (v === undefined || v === null) {
        if (opts && opts.required) return fail(field, "Ez a mező nem lehet üres.");
        return { ok: true, value: "" };
    }
    return checkString(v, field, max, opts);
}

function validateProjektek(v) {
    if (!Array.isArray(v)) return fail("projektek", "Lista szükséges.");
    if (v.length > 100) return fail("projektek", "Túl sok projekt (legfeljebb 100).");
    const out = [];
    for (let i = 0; i < v.length; i++) {
        const base = "projektek[" + i + "]";
        const p = v[i];
        if (!isPlainObject(p)) return fail(base, "Objektum szükséges.");
        const title = checkProjectText(p.title, base + ".title", LIMITS.title, { required: true });
        if (!title.ok) return title;
        if (p.sub !== undefined && typeof p.sub !== "string") return fail(base + ".sub", "Szöveg szükséges.");
        const sub = checkProjectText(p.sub, base + ".sub", LIMITS.sub);
        if (!sub.ok) return sub;
        const desc = checkProjectText(p.desc, base + ".desc", LIMITS.desc);
        if (!desc.ok) return desc;
        if (p.members !== undefined && !Array.isArray(p.members)) return fail(base + ".members", "Lista szükséges.");
        const members = checkProjectMembers(p.members, base + ".members");
        if (!members.ok) return members;

        const titleEn = checkProjectText(p.title_en, base + ".title_en", LIMITS.title);
        if (!titleEn.ok) return titleEn;
        const subEn = checkProjectText(p.sub_en, base + ".sub_en", LIMITS.sub);
        if (!subEn.ok) return subEn;
        const descEn = checkProjectText(p.desc_en, base + ".desc_en", LIMITS.desc);
        if (!descEn.ok) return descEn;
        const membersEn = checkProjectMembers(p.members_en, base + ".members_en");
        if (!membersEn.ok) return membersEn;
        const photo = checkProjectPhoto(p.photo, base + ".photo");
        if (!photo.ok) return photo;
        const photoFocus = checkProjectFocus(p.photoFocus, base + ".photoFocus");
        if (!photoFocus.ok) return photoFocus;
        const photoZoom = checkProjectZoom(p.photoZoom, base + ".photoZoom");
        if (!photoZoom.ok) return photoZoom;
        // Fél cellával alacsonyabb fotó a /projektek/ asztali lapon: opcionális logikai mező.
        if (p.photoShort !== undefined && typeof p.photoShort !== "boolean") {
            return fail(base + ".photoShort", "Logikai érték szükséges.");
        }
        const photoShort = p.photoShort === true;

        out.push({
            title: title.value, sub: sub.value, desc: desc.value, members: members.value,
            title_en: titleEn.value, sub_en: subEn.value, desc_en: descEn.value,
            members_en: membersEn.value, photo: photo.value, photoFocus: photoFocus.value,
            photoZoom: photoZoom.value, photoShort: photoShort,
        });
    }
    return { ok: true, value: out };
}

// Közösségi linkek: {name, url} — legfeljebb 4 elem.
// A repóban lévő régi {instagram, facebook} alakot is elfogadjuk és
// socials listára migráljuk (a nem üres URL-ekből, Instagram/Facebook névvel).
const ELERHETOSEG_SOCIALS_MAX = 4;
const ELERHETOSEG_SOCIAL_NAME_MAX = 40;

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
    let rawSocials;
    if (v.socials !== undefined && v.socials !== null) {
        if (!Array.isArray(v.socials)) return fail("elerhetoseg.socials", "Lista szükséges.");
        rawSocials = v.socials;
    } else {
        rawSocials = [];
        if (typeof v.instagram === "string" && v.instagram !== "") rawSocials.push({ name: "Instagram", url: v.instagram });
        if (typeof v.facebook === "string" && v.facebook !== "") rawSocials.push({ name: "Facebook", url: v.facebook });
    }
    if (rawSocials.length > ELERHETOSEG_SOCIALS_MAX) {
        return fail("elerhetoseg.socials", "Túl sok közösségi link (legfeljebb " + ELERHETOSEG_SOCIALS_MAX + ").");
    }
    const socials = [];
    for (let i = 0; i < rawSocials.length; i++) {
        const base = "elerhetoseg.socials[" + i + "]";
        const s = rawSocials[i];
        if (!isPlainObject(s)) return fail(base, "Objektum szükséges.");
        if (s.name !== undefined && typeof s.name !== "string") return fail(base + ".name", "Szöveg szükséges.");
        if (s.url !== undefined && typeof s.url !== "string") return fail(base + ".url", "Szöveg szükséges.");
        const name = checkString(s.name === undefined ? "" : s.name, base + ".name", ELERHETOSEG_SOCIAL_NAME_MAX);
        if (!name.ok) return name;
        const url = checkUrl(s.url === undefined ? "" : s.url, base + ".url");
        if (!url.ok) return url;
        socials.push({ name: name.value, url: url.value });
    }
    return {
        ok: true,
        value: { email: email.value, phone: phone.value, socials: socials },
    };
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIDEO_TYPED_RE = /^(?:vimeo:\d+(?:\?h=[0-9a-fA-F]+)?|dailymotion:[A-Za-z0-9]+|file:https?:\/\/\S+)$/;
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
        if (item.video.length > 500) return fail(base + ".video", "Túl hosszú videó-hivatkozás (legfeljebb 500 karakter).");
        if (!VIDEO_ID_RE.test(item.video) && !VIDEO_TYPED_RE.test(item.video)) {
            return fail(base + ".video", "Érvénytelen videó-hivatkozás (YouTube-id, vimeo:<id>, dailymotion:<id> vagy file:<url>).");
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

// Életrajz-modell: szekciók (title, text, list), a szekciók mindig
// {title:{hu,en}, text:{hu,en}, list:{title:{hu,en}, items:[{label,hu,en}]}}.
// A hu nem kötelező; ismeretlen kulcs eldobva; hiányzó mező → "".
const ELETRAJZ_MAX = 50;
const ELETRAJZ_TITLE_MAX = 120;
const ELETRAJZ_TEXT_MAX = 3000;
const ELETRAJZ_ITEMS_MAX = 60;
const ELETRAJZ_LABEL_MAX = 40;
const ELETRAJZ_ITEM_MAX = 300;

function checkBi(v, field, max) {
    if (v !== undefined && v !== null && !isPlainObject(v)) {
        return fail(field, "Objektum szükséges.");
    }
    const obj = isPlainObject(v) ? v : {};
    const hu = checkString(obj.hu === undefined ? "" : obj.hu, field + ".hu", max);
    if (!hu.ok) return hu;
    const en = checkString(obj.en === undefined ? "" : obj.en, field + ".en", max);
    if (!en.ok) return en;
    return { ok: true, value: { hu: hu.value, en: en.value } };
}

function validateEletrajz(v) {
    const field = "eletrajz";
    if (v === undefined || v === null) return { ok: true, value: { sections: [] } };
    if (!isPlainObject(v)) return fail(field, "Objektum szükséges.");
    if (v.sections === undefined) return { ok: true, value: { sections: [] } };
    if (!Array.isArray(v.sections)) return fail(field + ".sections", "Lista szükséges.");
    if (v.sections.length > ELETRAJZ_MAX) {
        return fail(field + ".sections", "Túl sok szekció (legfeljebb " + ELETRAJZ_MAX + ").");
    }
    const out = [];
    for (let i = 0; i < v.sections.length; i++) {
        const base = field + ".sections[" + i + "]";
        const sec = v.sections[i];
        if (!isPlainObject(sec)) return fail(base, "Objektum szükséges.");
        const title = checkBi(sec.title, base + ".title", ELETRAJZ_TITLE_MAX);
        if (!title.ok) return title;
        const text = checkBi(sec.text, base + ".text", ELETRAJZ_TEXT_MAX);
        if (!text.ok) return text;
        let listRaw = sec.list;
        if (listRaw === undefined || listRaw === null) listRaw = {};
        if (!isPlainObject(listRaw)) return fail(base + ".list", "Objektum szükséges.");
        const listTitle = checkBi(listRaw.title, base + ".list.title", ELETRAJZ_TITLE_MAX);
        if (!listTitle.ok) return listTitle;
        const itemsRaw = listRaw.items === undefined || listRaw.items === null ? [] : listRaw.items;
        if (!Array.isArray(itemsRaw)) return fail(base + ".list.items", "Lista szükséges.");
        if (itemsRaw.length > ELETRAJZ_ITEMS_MAX) {
            return fail(base + ".list.items", "Túl sok elem (legfeljebb " + ELETRAJZ_ITEMS_MAX + ").");
        }
        const items = [];
        for (let j = 0; j < itemsRaw.length; j++) {
            const ib = base + ".list.items[" + j + "]";
            const it = itemsRaw[j];
            if (!isPlainObject(it)) return fail(ib, "Objektum szükséges.");
            const label = checkString(it.label === undefined ? "" : it.label, ib + ".label", ELETRAJZ_LABEL_MAX);
            if (!label.ok) return label;
            const hu = checkString(it.hu === undefined ? "" : it.hu, ib + ".hu", ELETRAJZ_ITEM_MAX);
            if (!hu.ok) return hu;
            const en = checkString(it.en === undefined ? "" : it.en, ib + ".en", ELETRAJZ_ITEM_MAX);
            if (!en.ok) return en;
            items.push({ label: label.value, hu: hu.value, en: en.value });
        }
        out.push({
            title: title.value,
            text: text.value,
            list: { title: listTitle.value, items: items },
        });
    }
    return { ok: true, value: { sections: out } };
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
    ["linkText", LIMITS.shortText, {}],
    ["linkText_en", LIMITS.shortText, {}],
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
    // Kép nagyítása: ugyanaz a szabály, mint a projekteknél (1–3, 2 tizedes,
    // hiányzó → 1).
    const photoZoom = checkZoom(c.photoZoom, base + ".photoZoom", ZOOM_DEFAULT);
    if (!photoZoom.ok) return photoZoom;
    out.photoZoom = photoZoom.value;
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
    // Az ismeretlen / elavult jelölők (pl. a régi demó-flag) eldobva: a kimenet
    // csak a fenti ismert kulcsokat tartalmazza, és a bejövő extra kulcs nem hiba.
    return { ok: true, value: out };
}

function validateKoncertek(v) {
    if (!isPlainObject(v)) return fail("koncertek", "Objektum szükséges.");
    if (!Array.isArray(v.concerts)) return fail("koncertek.concerts", "Lista szükséges.");
    if (v.concerts.length > LIMITS.listMax) return fail("koncertek.concerts", "Túl sok koncert.");
    const out = {};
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
    eletrajz: validateEletrajz,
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
    validateEletrajz,
    validateKoncertek,
    validateTheme,
};
