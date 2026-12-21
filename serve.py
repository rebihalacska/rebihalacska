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
    "alt": {"hu": "Pethő Rebeka fuvolával", "en": "Pethő Rebeka with her flute"},
}
HERO_FOCUS_RE = re.compile(r"^(\d{1,3})% (\d{1,3})%$")
HERO_PATH_RE = re.compile(r"^/(?!/)(?!.*\.\.)\S*$")
HERO_URL_RE = re.compile(r"^https://\S+$", re.I)
MAX_HERO_ALT = 200

# Feltöltés (POST /api/admin/upload): max ~1,5 MB bináris, ~2 MB base64.
IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp")
MAX_UPLOAD_BYTES = 1536 * 1024
MAX_UPLOAD_BODY = 2_300_000
MAX_UPLOAD_READ = 8_000_000
B64_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")


def normalize_hero(value):
    """A hero mező normalizálása (hiányzó mező → alapérték); hibánál ValueError."""
    hero = {
        "src": HERO_DEFAULT["src"],
        "focus": HERO_DEFAULT["focus"],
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


def upload_hero_path(now):
    """UTC timestamp a fájlnévbe: hero-YYYYMMDD-HHMMSS-mmm.jpg."""
    stamp = now.strftime("%Y%m%d-%H%M%S") + "-%03d" % (now.microsecond // 1000)
    return "assets/photos/hero-" + stamp + ".jpg"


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
            error, message, blob = check_upload_body(body)
            if error:
                return self._send_json(400, {"error": error, "message": message})
            rel = upload_hero_path(datetime.datetime.now(datetime.timezone.utc))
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
