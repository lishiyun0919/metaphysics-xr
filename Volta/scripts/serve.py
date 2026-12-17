"""Local-only development server. Never exposes reference/, docs/, exports/ or source archives.

  python3 scripts/serve.py                 http://127.0.0.1:8765/     browser page   (/xr: VR page)
  python3 scripts/serve.py 9000            another port
  python3 scripts/serve.py --lan --https   for a Meta Quest 3 on the same Wi-Fi (see below)

WebXR runs only in a secure context: https://, or http://localhost on the headset itself.
  * Preferred (USB, nothing leaves the cable): keep the default, then on this computer run
        adb reverse tcp:8765 tcp:8765
    and open http://localhost:8765/xr in the Quest browser.
  * Same Wi-Fi: --lan --https binds every interface of this computer and serves HTTPS with a self-signed
    certificate that openssl writes to private/ (gitignored). Open https://<this computer's address>:8765/xr
    in the Quest browser and accept the certificate warning once. Anyone on that network can then load the
    page, so use it only on a network you trust, and stop it with Ctrl+C when the session is over.
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os, socket, ssl, subprocess, sys

ROOT = Path(__file__).resolve().parents[1]
ALLOW = {"app", "assets", "core"}
ROUTES = {"/": "/app/index.html", "/xr": "/app/xr.html", "/xr/": "/app/xr.html"}


class Local(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def send_head(self):
        raw = unquote(urlsplit(self.path).path)
        if raw in ROUTES:
            raw = self.path = ROUTES[raw]
        path = (ROOT / raw.lstrip("/")).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file() or path.relative_to(ROOT).parts[0] not in ALLOW:
            return self.send_error(404)
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        super().end_headers()


def lan_address():
    """The address other devices on the local network use for this computer (no packet is sent)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()


def certificate(addresses):
    """A self-signed certificate in private/ (gitignored), made once with openssl and reused for 30 days."""
    folder = ROOT / "private"
    folder.mkdir(exist_ok=True)
    cert, key = folder / "volta-local-cert.pem", folder / "volta-local-key.pem"
    if cert.is_file() and key.is_file():
        check = subprocess.run(["openssl", "x509", "-checkend", "86400", "-noout", "-in", str(cert)], capture_output=True)
        if check.returncode == 0:
            return cert, key
    san = ",".join(["DNS:localhost", "IP:127.0.0.1"] + ["IP:" + a for a in addresses if a])
    base = ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30",
            "-keyout", str(key), "-out", str(cert), "-subj", "/CN=volta-local"]
    try:
        made = subprocess.run(base + ["-addext", "subjectAltName=" + san], capture_output=True)
        if made.returncode != 0:                      # older openssl without -addext: still usable after the warning
            made = subprocess.run(base, capture_output=True)
    except FileNotFoundError:
        sys.exit("--https 需要 openssl。也可以改用 USB：adb reverse tcp:8765 tcp:8765，然后在头显中打开 http://localhost:8765/xr")
    if made.returncode != 0:
        sys.exit("openssl 没能生成证书：" + made.stderr.decode(errors="replace")[-400:])
    os.chmod(key, 0o600)
    return cert, key


if __name__ == "__main__":
    os.chdir(ROOT)
    if not (ROOT / "app/index.html").is_file():
        sys.exit("请先按 CLAUDE.md 创建 app/index.html。当前可运行 node --test tests/core.test.mjs")
    args = sys.argv[1:]
    unknown = [a for a in args if a.startswith("--") and a not in ("--lan", "--https")]
    if unknown:
        sys.exit("未知参数：%s（可用：端口号、--lan、--https）" % " ".join(unknown))
    lan, https = "--lan" in args, "--https" in args
    numbers = [a for a in args if not a.startswith("--")]
    port = int(numbers[0]) if numbers else 8765
    host = "0.0.0.0" if lan else "127.0.0.1"
    address = lan_address() if lan else None
    with ThreadingHTTPServer((host, port), Local) as server:
        scheme = "http"
        if https:
            cert, key = certificate([address])
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert, key)
            server.socket = context.wrap_socket(server.socket, server_side=True)
            scheme = "https"
        shown = address if lan and address else "127.0.0.1"
        print("Volta • %s://%s:%s/   VR：%s://%s:%s/xr   Ctrl+C 停止" % (scheme, shown, server.server_port, scheme, shown, server.server_port), flush=True)
        if lan:
            print("注意：--lan 让同一网络里的设备都能打开本页（只提供 app/、assets/、core/）。只在可信网络中使用，用完按 Ctrl+C 停止。", flush=True)
            if not https:
                print("头显上的 WebXR 需要 https 或 localhost：请加 --https，或改用 USB 的 adb reverse。", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
