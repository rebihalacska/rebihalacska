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
import http.server
import json
import os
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
}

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

    def _read_body_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > 2_000_000:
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
                    target = os.path.join(ROOT, rel)
                    tmp = target + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as fh:
                        json.dump(content[key], fh, ensure_ascii=False, indent=2)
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
