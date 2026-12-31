"""Run in the gateway's isolated test namespace, never against a live orderbook."""

from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import threading
import time


class Fixture(BaseHTTPRequestHandler):
    def reply(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.calls.append((self.command, self.path, self.headers, body))
        self.send_response(503 if self.path == "/api/hyperevm/ready" else 200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "public")
        self.end_headers()

    do_GET = do_POST = do_DELETE = do_PUT = reply


def check(method, path, expected, *, host="hyperevm.ophis.fi", origin="https://swap.ophis.fi", body=None, **headers):
    client = HTTPConnection("127.0.0.1", 8080, timeout=11)
    try:
        client.request(method, path, body, {
            "Host": host, "Origin": origin, "Content-Type": "application/json",
            "Authorization": "test", "Cookie": "test", **headers,
        })
        res = client.getresponse()
        res.read()
        assert res.status == expected, (method, path, res.status, expected)
        assert res.getheader("Cache-Control") == "no-store"
        if expected != 403:
            assert res.getheader("Access-Control-Allow-Origin") == origin
    finally:
        client.close()


if __name__ == "__main__":
    if not __debug__ or socket.gethostbyname("host.docker.internal") != "127.0.0.1":
        raise SystemExit("Use the isolated fixture namespace")
    with ThreadingHTTPServer(("127.0.0.1", 18099), Fixture) as server:
        server.calls = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        path = "/api/v1/quote"
        check("POST", path, 403, host="example.org")
        check("POST", path, 403, origin="https://example.org")
        for denied in ("/metrics", "/api/v1/partners", "/api/v1/quote/../orders", "/api/v1/QUOTE",
                       "/api/v1/%71uote", "/api/v2/trades", "/api/v1/quote?other=1"):
            check("POST", denied, 404)
        check("POST", path, 413, body=b"x" * 131073)
        check("OPTIONS", path, 204, **{"Access-Control-Request-Method": "POST"})
        assert not server.calls
        check("POST", "/api/hyperevm/ready", 503)
        check("GET", "/api/v2/trades?orderUid=0x" + "0" * 112, 200, origin="https://explorer.ophis.fi")
        check("PUT", "/api/v1/app_data/0x" + "1" * 64, 200, body=b"{}")
        check("DELETE", "/api/v1/orders", 200, body=b"[]")
        assert [x[3] for x in server.calls] == [b"", b"", b"{}", b"[]"]
        assert all("Authorization" not in h and "Cookie" not in h for _, _, h, _ in server.calls)
        check("POST", path, 200, body=b"{}")
        start = time.monotonic()
        with ThreadPoolExecutor(3) as pool:
            delayed = [pool.submit(check, "POST", path, 200, **{"CF-Connecting-IP": f"192.0.2.{i}"})
                       for i in (1, 2, 3)]
            time.sleep(0.3)
            check("POST", path, 429, **{"CF-Connecting-IP": "192.0.2.4"})
            check("GET", "/api/v1/version", 200)
            for request in delayed:
                request.result()
        assert 6 < time.monotonic() - start < 10
        assert sum(p == path for _, p, _, _ in server.calls) == 4
        server.shutdown()
        print("Gateway routes, headers, admission and shared quote limit passed.")
