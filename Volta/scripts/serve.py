"""Local-only development server. Never exposes reference/, docs/, exports/ or source archives."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os, sys

ROOT = Path(__file__).resolve().parents[1]
ALLOW = {"app", "assets", "core"}
class Local(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}
    def send_head(self):
        raw = unquote(urlsplit(self.path).path)
        if raw == "/":
            raw = self.path = "/app/index.html"
        path = (ROOT / raw.lstrip("/")).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file() or path.relative_to(ROOT).parts[0] not in ALLOW:
            return self.send_error(404)
        return super().send_head()
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        super().end_headers()
if __name__ == "__main__":
    os.chdir(ROOT)
    if not (ROOT / "app/index.html").is_file():
        sys.exit("请先按 CLAUDE.md 创建 app/index.html。当前可运行 node --test tests/core.test.mjs")
    port = int(sys.argv[1]) if len(sys.argv)>1 else 8765
    with ThreadingHTTPServer(("127.0.0.1",port),Local) as server:
        print("Volta • http://127.0.0.1:%s/  Ctrl+C 停止" % server.server_port,flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
