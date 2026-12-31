"""Local, supervised Ophis build. Never expose the Mini orderbook to the LAN."""
from functools import partial
from http.client import HTTPConnection, HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import threading
from urllib.parse import urlsplit

HOST = "127.0.0.1:4319"
ORIGIN = "http://" + HOST
ADDRESS = r"0x[0-9a-fA-F]{40}"
HASH = r"0x[0-9a-fA-F]{64}"
UID = r"0x[0-9a-fA-F]{112}"
ROUTES = {
    "GET": rf"version|token/{ADDRESS}/native_price|account/{ADDRESS}/orders|orders/{UID}(/status)?"
           rf"|app_data/{HASH}|transactions/{HASH}/orders|trades",
    "POST": "quote|orders",
    "PUT": f"app_data/{HASH}",
    "DELETE": "orders",
}
READY = "/api/hyperevm/ready"
LIMIT = 128 * 1024


class Orderbook(HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


class Swap(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass  # Wallet addresses and order identifiers stay out of request logs.

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()

    def handle_request(self):
        if self.headers.get_all("Host") != [HOST] or not self.path.startswith("/"):
            return self.send_error(403)
        if self.headers.get("Origin", ORIGIN) != ORIGIN or self.headers.get("Sec-Fetch-Site") not in ("same-origin", "none", None):
            return self.send_error(403)
        path = urlsplit(self.path).path
        if not path.startswith("/api/"):
            if self.command != "GET":
                return self.send_error(405)
            if path == "/" or path.startswith("/999/swap"):
                self.path = "/index.html"
            elif path == "/hyperevm" or path.startswith("/hyperevm/"):
                self.path = "/explorer.html"
            file = Path(self.translate_path(self.path)).resolve()
            if not file.is_relative_to(Path(self.directory).resolve()) or not file.is_file() or file.suffix == ".map":
                return self.send_error(404)
            return super().do_GET()
        if self.command != "GET" and self.headers.get_all("Origin") != [ORIGIN]:
            return self.send_error(403)
        if (self.command, path) not in (("POST", READY), ("GET", "/api/v2/trades")) and not re.fullmatch(
                r"/api/v1/(?:" + ROUTES[self.command] + ")", path):
            return self.send_error(404)
        if self.server.admit is None and self.command != "GET" and (self.command, self.path) != ("POST", "/api/v1/quote"):
            return self.send_error(503)
        length = self.headers.get("Content-Length", "0")
        if ("Transfer-Encoding" in self.headers or len(self.headers.get_all("Content-Length", [])) > 1
                or not re.fullmatch(r"[0-9]{1,6}", length) or int(length) > LIMIT):
            return self.send_error(413)
        if int(length) and (self.command == "GET" or self.headers.get_content_type() != "application/json"):
            return self.send_error(415)
        self.connection.settimeout(10)
        body = self.rfile.read(int(length))
        if len(body) != int(length):
            return self.send_error(400)
        if self.command == "POST" and path in (READY, "/api/v1/orders"):
            if not self.server.admit():
                return self.send_error(503)
        book = Orderbook("127.0.0.1", 18099, timeout=16)
        book.socket_path = self.server.tunnel
        try:
            book.request(self.command, self.path, body or None, {"Content-Type": "application/json"})
            response = book.getresponse()
            if path == READY and response.status != 204:
                return self.send_error(503)
            data = response.read(2_000_001)
            if len(data) > 2_000_000 or 300 <= response.status < 400:
                return self.send_error(502)
            self.send_response(response.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (OSError, HTTPException):
            self.send_error(502)
        finally:
            book.close()
        return None

    do_GET = do_POST = do_PUT = do_DELETE = handle_request

    def do_HEAD(self):
        self.send_error(405)


def serve(dist, tunnel, admit):
    with ThreadingHTTPServer(("127.0.0.1", 4319), partial(Swap, directory=str(dist))) as server:
        server.tunnel = str(tunnel)
        server.admit = admit
        print(ORIGIN + "/#/999/swap/HYPE/0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    os.umask(0o077)
    operator = Path(__file__).resolve().parent
    if len(sys.argv) < 2 or sys.argv[2:] not in ([], ["--read-only"]):
        raise SystemExit("Pass the private socket and optionally --read-only")
    tunnel = Path(sys.argv[1])
    if not tunnel.is_socket() or tunnel.stat().st_uid != os.getuid() or tunnel.stat().st_mode & 0o077:
        raise SystemExit("Private SSH socket required")
    lock = threading.Lock()

    def admit():
        if not lock.acquire(False):
            return False
        try:
            return subprocess.run([operator / "Trial-HyperEVM.command", "--admit"], timeout=14,
                                  stdin=subprocess.DEVNULL).returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return False
        finally:
            lock.release()

    check = None if sys.argv[2:] else admit
    if check and not check():
        raise SystemExit("Admission closed. Check the supervised session.")
    serve(operator.parent / "dist-attended", tunnel, check)
