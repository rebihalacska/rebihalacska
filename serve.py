#!/usr/bin/env python3
"""No-cache static server for the rebi-site dev preview.

    python3 serve.py [port]

Serves the repository root on 0.0.0.0 so it is reachable over Tailscale.
"""
import http.server
import os
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8752
ROOT = os.path.dirname(os.path.abspath(__file__))


# Working material stays local even on the dev server.
DENY = {"data", "cache", "scripts", "tools", "plans", "EDITING", "AGENTS.md", ".git", "__pycache__"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def _denied(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        parts = [p for p in path.split("/") if p]
        return any(p in DENY or p.startswith(".") for p in parts)

    def do_GET(self):
        if self._denied():
            return self.send_error(404)
        return super().do_GET()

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
