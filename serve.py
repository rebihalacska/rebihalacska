#!/usr/bin/env python3
"""No-cache static server for the rebi-site dev preview.

    python3 serve.py [port]

Serves the repository root on 0.0.0.0 so it is reachable over Tailscale.

Dev-only admin API: the local preview has no Vercel Functions, so this server
answers the `/api/admin/*` endpoints itself, reading/writing the content JSON
directly on disk. The dev password is `ADMIN_DEV_PASSWORD` (default: "admin")
and the session cookie is a plain non-Secure marker — the real auth (scrypt hash
+ HMAC-signed cookie + GitHub commit) lives in `api/` and only runs on Vercel.
"""
import base64
import datetime
import http.server
import json
import os
import re
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8752
ROOT = os.path.dirname(os.path.abspath(__file__))

DEV_PASSWORD = os.environ.get("ADMIN_DEV_PASSWORD", "admin")
COOKIE_NAME = "rebi_admin"
COOKIE_VAL = "dev-ok"

# Dev publish writes these JSON files directly (whitelist only).
CONTENT_FILES = {
    "altalanos": "content/altalanos.json",
    "projektek": "content/projektek.json",
    "elerhetoseg": "content/elerhetoseg.json",
    "felvetelek": "content/felvetelek.json",
    "eletrajz": "content/eletrajz.json",
    "koncertek": "concerts.json",
    "theme": "content/theme.json",
}

# Téma-modell — ugyanaz a whitelist, hex- és kontraszt-szabály, mint az
# api/_lib/validate.js validateTheme-jében.
THEME_FONTS = ("librebaskerville", "ebgaramond", "newsreader", "spectral", "literata", "lora")
THEME_COLOR_KEYS = ("bg", "dim", "ink", "ink2", "rule", "accent")
THEME_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
THEME_MIN_CONTRAST = 4.5
THEME_DEFAULT = {
    "font": "librebaskerville",
    "colors": {
        "bg": "#f4eddf", "dim": "#eadfcc", "ink": "#221d15",
        "ink2": "#62594a", "rule": "#c6b9a1", "accent": "#b00d14",
    },
}

# A főoldal hero képe — ugyanaz a modell és szabály, mint az api/_lib/validate.js-ben.
HERO_DEFAULT = {
    "src": "/assets/photos/0328.jpg",
    "focus": "50% 0%",
    "zoom": 1,
    "alt": {"hu": "Pethő Rebeka fuvolával", "en": "Pethő Rebeka with her flute"},
}
HERO_FOCUS_RE = re.compile(r"^(\d{1,3})% (\d{1,3})%$")
ZOOM_MIN = 1
ZOOM_MAX = 3
ZOOM_DEFAULT = 1
HERO_PATH_RE = re.compile(r"^/(?!/)(?!.*\.\.)\S*$")
HERO_URL_RE = re.compile(r"^https://\S+$", re.I)
MAX_HERO_ALT = 200

# Feltöltés (POST /api/admin/upload): max ~1,5 MB bináris, ~2 MB base64.
IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp")
MAX_UPLOAD_BYTES = 1536 * 1024
MAX_UPLOAD_BODY = 2_300_000
MAX_UPLOAD_READ = 8_000_000
B64_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")

# Feltöltési slotok: fájlnév-előtag (az api/admin/upload.js SLOTS párja).
UPLOAD_SLOTS = {"hero": "hero-", "project": "project-"}
MSG_UNKNOWN_SLOT = "Ismeretlen feltöltési slot."

# Projekt-modell — ugyanaz a normalizálás, mint az api/_lib/validate.js validateProjektek-jében.
PROJECT_PHOTO_PATH_RE = re.compile(r"^/(?!/)(?!.*\.\.)\S*$")
PROJECT_PHOTO_URL_RE = re.compile(r"^https?://\S+$", re.I)
PROJECT_FOCUS_RE = re.compile(r"^(\d{1,3})% (\d{1,3})%$")
PROJECT_DEFAULT_FOCUS = "50% 20%"
PROJECT_MAX = 100
PROJECT_TITLE_MAX = 120
PROJECT_SUB_MAX = 120
PROJECT_DESC_MAX = 3000
PROJECT_MEMBER_MAX = 200
PROJECT_MEMBERS_MAX = 100
PROJECT_PHOTO_MAX = 400


def _zoom_value(value, prefix=""):
    """Nagyítás 1–3 között (2 tizedesre kerekítve); hiányzó → 1. Hibánál ValueError."""
    if value is None:
        return ZOOM_DEFAULT
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(prefix + "Szám szükséges.")
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError(prefix + "Szám szükséges.")
    z = round(float(value), 2)
    if z < ZOOM_MIN or z > ZOOM_MAX:
        raise ValueError(prefix + "A nagyítás 1 és 3 között lehet.")
    return int(z) if z == int(z) else z


def normalize_hero(value):
    """A hero mező normalizálása (hiányzó mező → alapérték); hibánál ValueError."""
    hero = {
        "src": HERO_DEFAULT["src"],
        "focus": HERO_DEFAULT["focus"],
        "zoom": HERO_DEFAULT["zoom"],
        "alt": dict(HERO_DEFAULT["alt"]),
    }
    if value is None:
        return hero
    if not isinstance(value, dict):
        raise ValueError("Objektum szükséges.")
    src = value.get("src")
    if src is not None:
        if not isinstance(src, str):
            raise ValueError("Szöveg szükséges.")
        if len(src) > 400:
            raise ValueError("Túl hosszú útvonal (legfeljebb 400 karakter).")
        if not HERO_PATH_RE.match(src) and not HERO_URL_RE.match(src):
            raise ValueError("Érvénytelen képútvonal (/… vagy https://… szükséges).")
        hero["src"] = src
    focus = value.get("focus")
    if focus is not None:
        if not isinstance(focus, str):
            raise ValueError("Szöveg szükséges.")
        m = HERO_FOCUS_RE.match(focus.strip())
        if not m:
            raise ValueError("Érvénytelen fókuszpont (pl. 50% 0%).")
        fx, fy = int(m.group(1)), int(m.group(2))
        if fx > 100 or fy > 100:
            raise ValueError("A fókuszpont 0–100% között lehet.")
        hero["focus"] = "%d%% %d%%" % (fx, fy)
    zoom = value.get("zoom")
    if zoom is not None:
        hero["zoom"] = _zoom_value(zoom)
    alt = value.get("alt")
    if alt is not None:
        if not isinstance(alt, dict):
            raise ValueError("Objektum szükséges.")
        for k in alt:
            if k not in ("hu", "en"):
                raise ValueError("Ismeretlen mező.")
        for lang in ("hu", "en"):
            if lang in alt:
                v = alt[lang]
                if not isinstance(v, str):
                    raise ValueError("Szöveg szükséges.")
                if len(v) > MAX_HERO_ALT:
                    raise ValueError("Túl hosszú szöveg (legfeljebb 200 karakter).")
                hero["alt"][lang] = v
    return hero


def _project_str(value, field, max_len, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(field + ": Szöveg szükséges.")
    if required and not value.strip():
        raise ValueError(field + ": Ez a mező nem lehet üres.")
    if len(value) > max_len:
        raise ValueError(field + ": Túl hosszú szöveg (legfeljebb %d karakter)." % max_len)
    return value


def _project_members(value, field):
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(field + ": Lista szükséges.")
    if len(value) > PROJECT_MEMBERS_MAX:
        raise ValueError(field + ": Túl sok tag.")
    out = []
    for i, m in enumerate(value):
        if not isinstance(m, str):
            raise ValueError("%s[%d]: Szöveg szükséges." % (field, i))
        if not m.strip():
            raise ValueError("%s[%d]: Ez a mező nem lehet üres." % (field, i))
        if len(m) > PROJECT_MEMBER_MAX:
            raise ValueError("%s[%d]: Túl hosszú név (legfeljebb %d karakter)." % (field, i, PROJECT_MEMBER_MAX))
        out.append(m)
    return out


def normalize_project(value, index):
    base = "projektek[%d]" % index
    if not isinstance(value, dict):
        raise ValueError(base + ": Objektum szükséges.")
    title = _project_str(value.get("title"), base + ".title", PROJECT_TITLE_MAX, required=True)
    sub = _project_str(value.get("sub"), base + ".sub", PROJECT_SUB_MAX)
    desc = _project_str(value.get("desc"), base + ".desc", PROJECT_DESC_MAX)
    members = _project_members(value.get("members"), base + ".members")
    title_en = _project_str(value.get("title_en"), base + ".title_en", PROJECT_TITLE_MAX)
    sub_en = _project_str(value.get("sub_en"), base + ".sub_en", PROJECT_SUB_MAX)
    desc_en = _project_str(value.get("desc_en"), base + ".desc_en", PROJECT_DESC_MAX)
    members_en = _project_members(value.get("members_en"), base + ".members_en")

    photo = value.get("photo")
    if photo is None:
        photo = ""
    if not isinstance(photo, str):
        raise ValueError(base + ".photo: Szöveg szükséges.")
    photo = photo.strip()
    if photo:
        if len(photo) > PROJECT_PHOTO_MAX:
            raise ValueError(base + ".photo: Túl hosszú útvonal (legfeljebb %d karakter)." % PROJECT_PHOTO_MAX)
        if not PROJECT_PHOTO_PATH_RE.match(photo) and not PROJECT_PHOTO_URL_RE.match(photo):
            raise ValueError(base + ".photo: Érvénytelen képútvonal (/… vagy https://… szükséges).")

    focus = value.get("photoFocus")
    if focus is None:
        focus = PROJECT_DEFAULT_FOCUS
    if not isinstance(focus, str):
        raise ValueError(base + ".photoFocus: Szöveg szükséges.")
    m = PROJECT_FOCUS_RE.match(focus.strip())
    if not m:
        raise ValueError(base + ".photoFocus: Érvénytelen fókuszpont (pl. 50% 20%).")
    fx, fy = int(m.group(1)), int(m.group(2))
    if fx > 100 or fy > 100:
        raise ValueError(base + ".photoFocus: A fókuszpont 0–100% között lehet.")
    photo_focus = "%d%% %d%%" % (fx, fy)

    photo_zoom = _zoom_value(value.get("photoZoom"), base + ".photoZoom: ")

    photo_short = value.get("photoShort")
    if photo_short is None:
        photo_short = False
    if not isinstance(photo_short, bool):
        raise ValueError(base + ".photoShort: Logikai érték szükséges.")

    return {
        "title": title, "sub": sub, "desc": desc, "members": members,
        "title_en": title_en, "sub_en": sub_en, "desc_en": desc_en, "members_en": members_en,
        "photo": photo, "photoFocus": photo_focus, "photoZoom": photo_zoom,
        "photoShort": photo_short,
    }


def normalize_projektek(value):
    """A projektek lista normalizálása (hiányzó kulcsok → alapérték); hibánál ValueError."""
    if not isinstance(value, list):
        raise ValueError("Lista szükséges.")
    if len(value) > PROJECT_MAX:
        raise ValueError("Túl sok projekt (legfeljebb 100).")
    return [normalize_project(p, i) for i, p in enumerate(value)]


# Életrajz-modell — ugyanaz a normalizálás, mint az api/_lib/validate.js
# validateEletrajz-ában (szekciók: title/text/list, ismeretlen kulcs eldobva).
ELETRAJZ_MAX = 50
ELETRAJZ_TITLE_MAX = 120
ELETRAJZ_TEXT_MAX = 3000
ELETRAJZ_ITEMS_MAX = 60
ELETRAJZ_LABEL_MAX = 40
ELETRAJZ_ITEM_MAX = 300


def _eletrajz_bi(value, field, max_len):
    if value is None:
        value = {}
    if not isinstance(value, dict):
        raise ValueError(field + ": Objektum szükséges.")
    out = {}
    for lang in ("hu", "en"):
        v = value.get(lang)
        if v is None:
            v = ""
        if not isinstance(v, str):
            raise ValueError(field + "." + lang + ": Szöveg szükséges.")
        if len(v) > max_len:
            raise ValueError(
                field + "." + lang + ": Túl hosszú szöveg (legfeljebb %d karakter)." % max_len
            )
        out[lang] = v
    return out


def normalize_eletrajz(value):
    """Az életrajz szekciók normalizálása (hiányzó → alapérték); hibánál ValueError."""
    if value is None:
        return {"sections": []}
    if not isinstance(value, dict):
        raise ValueError("Objektum szükséges.")
    sections = value.get("sections")
    if sections is None:
        return {"sections": []}
    if not isinstance(sections, list):
        raise ValueError("eletrajz.sections: Lista szükséges.")
    if len(sections) > ELETRAJZ_MAX:
        raise ValueError("eletrajz.sections: Túl sok szekció (legfeljebb %d)." % ELETRAJZ_MAX)
    out = []
    for i, sec in enumerate(sections):
        base = "eletrajz.sections[%d]" % i
        if not isinstance(sec, dict):
            raise ValueError(base + ": Objektum szükséges.")
        title = _eletrajz_bi(sec.get("title"), base + ".title", ELETRAJZ_TITLE_MAX)
        text = _eletrajz_bi(sec.get("text"), base + ".text", ELETRAJZ_TEXT_MAX)
        lst = sec.get("list")
        if lst is None:
            lst = {}
        if not isinstance(lst, dict):
            raise ValueError(base + ".list: Objektum szükséges.")
        list_title = _eletrajz_bi(lst.get("title"), base + ".list.title", ELETRAJZ_TITLE_MAX)
        items_raw = lst.get("items")
        if items_raw is None:
            items_raw = []
        if not isinstance(items_raw, list):
            raise ValueError(base + ".list.items: Lista szükséges.")
        if len(items_raw) > ELETRAJZ_ITEMS_MAX:
            raise ValueError(base + ".list.items: Túl sok elem (legfeljebb %d)." % ELETRAJZ_ITEMS_MAX)
        items = []
        for j, it in enumerate(items_raw):
            ib = base + ".list.items[%d]" % j
            if not isinstance(it, dict):
                raise ValueError(ib + ": Objektum szükséges.")
            label = _project_str(it.get("label"), ib + ".label", ELETRAJZ_LABEL_MAX)
            hu = _project_str(it.get("hu"), ib + ".hu", ELETRAJZ_ITEM_MAX)
            en = _project_str(it.get("en"), ib + ".en", ELETRAJZ_ITEM_MAX)
            items.append({"label": label, "hu": hu, "en": en})
        out.append({"title": title, "text": text, "list": {"title": list_title, "items": items}})
    return {"sections": out}


# Elérhetőség — ugyanaz a normalizálás, mint az api/_lib/validate.js
# validateElerhetoseg-jében: {email, phone, socials:[{name, url}]} (max 4).
# A régi {instagram, facebook} alakot is elfogadja (socials-ra migrál).
ELERHETOSEG_EMAIL_MAX = 200
ELERHETOSEG_PHONE_MAX = 60
ELERHETOSEG_SOCIALS_MAX = 4
ELERHETOSEG_SOCIAL_NAME_MAX = 40
ELERHETOSEG_URL_MAX = 400
ELERHETOSEG_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
ELERHETOSEG_PHONE_RE = re.compile(r"^[0-9+()\-./\s]+$")
ELERHETOSEG_URL_RE = re.compile(r"^https?://\S+$", re.I)


def normalize_elerhetoseg(value):
    """Az elérhetőség normalizálása (socials lista, régi alak migrálása); hibánál ValueError."""
    if not isinstance(value, dict):
        raise ValueError("Objektum szükséges.")
    email = value.get("email")
    if not isinstance(email, str):
        raise ValueError("elerhetoseg.email: Szöveg szükséges.")
    if not email.strip():
        raise ValueError("elerhetoseg.email: Ez a mező nem lehet üres.")
    if len(email) > ELERHETOSEG_EMAIL_MAX:
        raise ValueError("elerhetoseg.email: Túl hosszú szöveg (legfeljebb %d karakter)." % ELERHETOSEG_EMAIL_MAX)
    if not ELERHETOSEG_EMAIL_RE.match(email):
        raise ValueError("elerhetoseg.email: Érvénytelen e-mail cím.")
    phone = value.get("phone")
    if not isinstance(phone, str):
        raise ValueError("elerhetoseg.phone: Szöveg szükséges.")
    if not phone.strip():
        raise ValueError("elerhetoseg.phone: Ez a mező nem lehet üres.")
    if len(phone) > ELERHETOSEG_PHONE_MAX:
        raise ValueError("elerhetoseg.phone: Túl hosszú szöveg (legfeljebb %d karakter)." % ELERHETOSEG_PHONE_MAX)
    if not ELERHETOSEG_PHONE_RE.match(phone) or len(re.sub(r"\D", "", phone)) < 6:
        raise ValueError("elerhetoseg.phone: Érvénytelen telefonszám.")

    raw = value.get("socials")
    if raw is None:
        raw = []
        ig = value.get("instagram")
        fb = value.get("facebook")
        if isinstance(ig, str) and ig:
            raw.append({"name": "Instagram", "url": ig})
        if isinstance(fb, str) and fb:
            raw.append({"name": "Facebook", "url": fb})
    if not isinstance(raw, list):
        raise ValueError("elerhetoseg.socials: Lista szükséges.")
    if len(raw) > ELERHETOSEG_SOCIALS_MAX:
        raise ValueError("elerhetoseg.socials: Túl sok közösségi link (legfeljebb %d)." % ELERHETOSEG_SOCIALS_MAX)
    socials = []
    for i, s in enumerate(raw):
        base = "elerhetoseg.socials[%d]" % i
        if not isinstance(s, dict):
            raise ValueError(base + ": Objektum szükséges.")
        name = s.get("name")
        if name is None:
            name = ""
        if not isinstance(name, str):
            raise ValueError(base + ".name: Szöveg szükséges.")
        if len(name) > ELERHETOSEG_SOCIAL_NAME_MAX:
            raise ValueError(
                base + ".name: Túl hosszú szöveg (legfeljebb %d karakter)." % ELERHETOSEG_SOCIAL_NAME_MAX
            )
        url = s.get("url")
        if url is None:
            url = ""
        if not isinstance(url, str):
            raise ValueError(base + ".url: Szöveg szükséges.")
        if len(url) > ELERHETOSEG_URL_MAX:
            raise ValueError(
                base + ".url: Túl hosszú szöveg (legfeljebb %d karakter)." % ELERHETOSEG_URL_MAX
            )
        if url and not ELERHETOSEG_URL_RE.match(url):
            raise ValueError(base + ".url: Érvénytelen URL (http:// vagy https:// szükséges).")
        socials.append({"name": name, "url": url})
    return {"email": email, "phone": phone, "socials": socials}


def normalize_koncertek(value):
    """A koncertek normalizálása: a régi `demo` jelölő eldobva (top-level és
    koncertenként is), más kulcs érintetlen; hibánál ValueError."""
    if not isinstance(value, dict):
        raise ValueError("Objektum szükséges.")
    out = {k: v for k, v in value.items() if k != "demo"}
    concerts = out.get("concerts")
    if isinstance(concerts, list):
        out["concerts"] = [
            {k: v for k, v in c.items() if k != "demo"} if isinstance(c, dict) else c
            for c in concerts
        ]
    return out


def hex_luminance(hex_color):
    chans = []
    for i in (1, 3, 5):
        c = int(hex_color[i:i + 2], 16) / 255.0
        chans.append(c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * chans[0] + 0.7152 * chans[1] + 0.0722 * chans[2]


def contrast_ratio(a, b):
    la, lb = hex_luminance(a), hex_luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def normalize_theme(value):
    """A téma normalizálása (ismeretlen kulcs eldobva); hibánál ValueError."""
    if not isinstance(value, dict):
        raise ValueError("Objektum szükséges.")
    font = value.get("font")
    if not isinstance(font, str) or font not in THEME_FONTS:
        raise ValueError("Érvénytelen betűcsalád.")
    colors = value.get("colors")
    if not isinstance(colors, dict):
        raise ValueError("Objektum szükséges.")
    out = {}
    for key in THEME_COLOR_KEYS:
        c = colors.get(key)
        if not isinstance(c, str) or not THEME_HEX_RE.match(c):
            raise ValueError("Érvénytelen szín (pl. #f4eddf).")
        out[key] = c.lower()
    if contrast_ratio(out["ink"], out["bg"]) < THEME_MIN_CONTRAST:
        raise ValueError("A tinta és a háttér kontrasztja 4.5:1 alatt van.")
    return {"font": font, "colors": out}


def default_theme():
    return {"font": THEME_DEFAULT["font"], "colors": dict(THEME_DEFAULT["colors"])}


def image_magic_ok(data, mime):
    if mime == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if mime == "image/png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if mime == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


def upload_image_path(slot, now):
    """UTC timestamp a fájlnévbe: <slot>-YYYYMMDD-HHMMSS-mmm.jpg."""
    stamp = now.strftime("%Y%m%d-%H%M%S") + "-%03d" % (now.microsecond // 1000)
    return "assets/photos/" + UPLOAD_SLOTS[slot] + stamp + ".jpg"


def upload_hero_path(now):
    """UTC timestamp a fájlnévbe: hero-YYYYMMDD-HHMMSS-mmm.jpg."""
    return upload_image_path("hero", now)


def check_upload_body(body):
    """-> (error, message, blob). Sikernél error=None, blob=bytes."""
    if not isinstance(body, dict):
        return ("invalid", "Csak kép tölthető fel.", None)
    mime = body.get("mime")
    if not isinstance(mime, str) or mime not in IMAGE_MIMES:
        return ("invalid", "Csak kép tölthető fel.", None)
    data = body.get("data")
    if not isinstance(data, str):
        return ("invalid", "Csak kép tölthető fel.", None)
    b64 = data.strip()
    prefix = re.match(r"^data:[^,]*;base64,", b64, re.I)
    if prefix:
        b64 = b64[prefix.end():]
    b64 = re.sub(r"\s+", "", b64)
    if not b64 or len(b64) % 4 != 0 or not B64_RE.match(b64):
        return ("invalid", "Csak kép tölthető fel.", None)
    if len(b64) > (MAX_UPLOAD_BYTES + 2) // 3 * 4:
        return ("too_large", "A kép túl nagy.", None)
    try:
        blob = base64.b64decode(b64)
    except (ValueError, TypeError):
        return ("invalid", "Csak kép tölthető fel.", None)
    if not blob:
        return ("invalid", "Csak kép tölthető fel.", None)
    if len(blob) > MAX_UPLOAD_BYTES:
        return ("too_large", "A kép túl nagy.", None)
    if not image_magic_ok(blob, mime):
        return ("invalid", "Csak kép tölthető fel.", None)
    return (None, None, blob)


# Working material stays local even on the dev server.
DENY = {"data", "cache", "scripts", "tools", "plans", "EDITING", "AGENTS.md", ".git", "__pycache__"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # ── helpers ────────────────────────────────────────────────────────────
    def _path(self):
        return self.path.split("?", 1)[0].split("#", 1)[0]

    def _denied(self):
        parts = [p for p in self._path().split("/") if p]
        return any(p in DENY or p.startswith(".") for p in parts)

    def _send_json(self, status, payload, cookie=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _authed(self):
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            name, _, value = part.strip().partition("=")
            if name == COOKIE_NAME and value == COOKIE_VAL:
                return True
        return False

    def _read_body_json(self, limit=2_000_000):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > limit:
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return None

    # ── routing ────────────────────────────────────────────────────────────
    def do_GET(self):
        path = self._path()
        if path == "/api/admin/session":
            return self._send_json(200, {"ok": self._authed()})
        if path == "/api/admin/content":
            if not self._authed():
                return self._send_json(401, {"error": "unauthorized", "message": "Jelentkezz be."})
            out = {}
            try:
                for key, rel in CONTENT_FILES.items():
                    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
                        out[key] = json.load(fh)
            except (OSError, ValueError) as exc:
                return self._send_json(500, {"error": "content_unavailable", "message": str(exc)})
            # Régi fájl (hero nélkül) is érvényes: a hiányzó hero alapértékkel jön.
            if isinstance(out.get("altalanos"), dict):
                try:
                    out["altalanos"]["hero"] = normalize_hero(out["altalanos"].get("hero"))
                except ValueError:
                    out["altalanos"]["hero"] = normalize_hero(None)
            try:
                out["theme"] = normalize_theme(out.get("theme"))
            except ValueError:
                out["theme"] = default_theme()
            if isinstance(out.get("projektek"), list):
                try:
                    out["projektek"] = normalize_projektek(out["projektek"])
                except ValueError:
                    pass
            if isinstance(out.get("eletrajz"), dict):
                try:
                    out["eletrajz"] = normalize_eletrajz(out["eletrajz"])
                except ValueError:
                    pass
            # Régi {instagram, facebook} alak → socials (a kliens is migrál).
            if isinstance(out.get("elerhetoseg"), dict):
                try:
                    out["elerhetoseg"] = normalize_elerhetoseg(out["elerhetoseg"])
                except ValueError:
                    pass
            return self._send_json(200, out)
        if path.startswith("/api/"):
            return self._send_json(404, {"error": "not_found"})
        if self._denied():
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        path = self._path()
        if path == "/api/admin/login":
            body = self._read_body_json() or {}
            pw = body.get("password") if isinstance(body.get("password"), str) else ""
            if pw and pw == DEV_PASSWORD:
                cookie = (
                    f"{COOKIE_NAME}={COOKIE_VAL}; Path=/; HttpOnly; SameSite=Lax; "
                    "Max-Age=34560000"
                )
                return self._send_json(200, {"ok": True}, cookie=cookie)
            return self._send_json(401, {"error": "invalid", "message": "Hibás jelszó."})
        if path == "/api/admin/logout":
            cookie = f"{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
            return self._send_json(200, {"ok": True}, cookie=cookie)
        if path == "/api/admin/upload":
            if not self._authed():
                return self._send_json(401, {"error": "unauthorized", "message": "Jelentkezz be."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            raw = self.rfile.read(length) if 0 < length <= MAX_UPLOAD_READ else b""
            if length <= 0:
                return self._send_json(400, {"error": "invalid", "message": "Csak kép tölthető fel."})
            if length > MAX_UPLOAD_BODY:
                return self._send_json(400, {"error": "too_large", "message": "A kép túl nagy."})
            try:
                body = json.loads(raw.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                return self._send_json(400, {"error": "invalid", "message": "Csak kép tölthető fel."})
            slot = body.get("slot") if isinstance(body, dict) else None
            if slot is None or slot == "":
                slot = "hero"
            if not isinstance(slot, str) or slot not in UPLOAD_SLOTS:
                return self._send_json(400, {"error": "invalid", "message": MSG_UNKNOWN_SLOT})
            error, message, blob = check_upload_body(body)
            if error:
                return self._send_json(400, {"error": error, "message": message})
            rel = upload_image_path(slot, datetime.datetime.now(datetime.timezone.utc))
            target = os.path.join(ROOT, *rel.split("/"))
            try:
                os.makedirs(os.path.dirname(target), exist_ok=True)
                tmp = target + ".tmp"
                with open(tmp, "wb") as fh:
                    fh.write(blob)
                os.replace(tmp, target)
            except OSError as exc:
                return self._send_json(500, {"error": "write_failed", "message": str(exc)})
            return self._send_json(200, {"ok": True, "path": "/" + rel})
        if path == "/api/admin/publish":
            if not self._authed():
                return self._send_json(401, {"error": "unauthorized", "message": "Jelentkezz be."})
            body = self._read_body_json() or {}
            content = body.get("content")
            if not isinstance(content, dict):
                return self._send_json(400, {"error": "invalid", "message": "Hiányzó tartalom."})
            written = []
            try:
                for key, rel in CONTENT_FILES.items():
                    if key not in content:
                        continue
                    value = content[key]
                    # A hero ugyanazt a normalizálást kapja, mint az api/_lib/validate.js-ben.
                    if key == "altalanos" and isinstance(value, dict):
                        try:
                            value = dict(value)
                            value["hero"] = normalize_hero(value.get("hero"))
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "altalanos.hero"},
                            )
                    # A téma ugyanazt a validálást kapja, mint az api/_lib/validate.js-ben.
                    if key == "theme":
                        try:
                            value = normalize_theme(value)
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "theme"},
                            )
                    # A projektek ugyanazt a normalizálást kapják, mint az api/_lib/validate.js-ben.
                    if key == "projektek":
                        try:
                            value = normalize_projektek(value)
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "projektek"},
                            )
                    # Az életrajz ugyanazt a normalizálást kapja, mint az api/_lib/validate.js-ben.
                    if key == "eletrajz":
                        try:
                            value = normalize_eletrajz(value)
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "eletrajz"},
                            )
                    # Az elérhetőség ugyanazt a normalizálást kapja (socials lista, max 4).
                    if key == "elerhetoseg":
                        try:
                            value = normalize_elerhetoseg(value)
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "elerhetoseg"},
                            )
                    # A koncertek: a régi `demo` jelölő eldobva (mint a validate.js-ben).
                    if key == "koncertek":
                        try:
                            value = normalize_koncertek(value)
                        except ValueError as exc:
                            return self._send_json(
                                400,
                                {"error": "invalid", "message": str(exc), "field": "koncertek"},
                            )
                    target = os.path.join(ROOT, rel)
                    tmp = target + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as fh:
                        json.dump(value, fh, ensure_ascii=False, indent=2)
                        fh.write("\n")
                    os.replace(tmp, target)
                    written.append(rel)
            except (OSError, ValueError) as exc:
                return self._send_json(500, {"error": "write_failed", "message": str(exc)})
            # Local dev: the files are written on disk and the no-cache server
            # serves them immediately — this counts as live in the dev loop.
            return self._send_json(200, {"ok": True, "live": True, "written": written})
        if path.startswith("/api/"):
            return self._send_json(404, {"error": "not_found"})
        return self.send_error(405)

    def do_HEAD(self):
        if self._denied():
            return self.send_error(404)
        return super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, format, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), format % args))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with Server(("0.0.0.0", PORT), Handler) as httpd:
        print(f"rebi-site on http://0.0.0.0:{PORT}", flush=True)
        httpd.serve_forever()
