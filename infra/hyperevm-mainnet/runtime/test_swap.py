"""Exercise the local bridge without any RPC, signing process or wallet."""
from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
import runpy
import tempfile
import threading
import unittest
from unittest.mock import patch

api = runpy.run_path(Path(__file__).with_name("swap.py"))


class TestSwap(unittest.TestCase):
    def test_only_the_local_build_can_request_admission(self):
        with tempfile.TemporaryDirectory() as dist, ThreadingHTTPServer(
                ("127.0.0.1", 0), partial(api["Swap"], directory=dist)) as server:
            Path(dist, "index.html").write_text("swap")
            Path(dist, "explorer.html").write_text("explorer")
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            server.admit = lambda: False
            server.tunnel = str(Path(dist, "unused"))
            thread.start()

            def request(path, method="POST", **headers):
                client = HTTPConnection(*server.server_address, timeout=2)
                try:
                    client.request(method, path, headers={"Host": api["HOST"], "Origin": api["ORIGIN"]} | headers)
                    return client.getresponse().status
                finally:
                    client.close()

            ready = api["READY"]
            try:
                self.assertEqual(request("/999/swap/HYPE", "GET"), 200)
                for page in ("orders/uid", "address/owner", "tx/hash"):
                    self.assertEqual(request("/hyperevm/" + page, "GET"), 200)
                self.assertEqual(request("/hyperevm/orders/uid"), 405)
                self.assertEqual(request("/hyperevm-not-a-page", "GET"), 404)
                self.assertEqual(request("/restricted", "GET"), 404)
                self.assertEqual(request("/api/v1/partners"), 404)
                self.assertEqual(request("/api/v2/trades"), 404)
                self.assertEqual(request("/api/v2/orders", "GET"), 404)
                for version in ("v1", "v2"):
                    self.assertEqual(request(f"/api/{version}/trades?orderUid=0x{'a' * 112}", "GET"), 502)
                self.assertEqual(request("/api/v1/quote/../orders"), 404)
                self.assertEqual(request(ready, Host="example.org"), 403)
                self.assertEqual(request(ready, Origin="https://example.org"), 403)
                self.assertEqual(request(ready, **{"Content-Length": "160000"}), 413)
                self.assertEqual(request(ready), 503)
                self.assertEqual(request("/api/v1/orders"), 503)
                server.admit = lambda: True
                self.assertEqual(request(ready), 502)
                with patch.dict(api["Swap"].handle_request.__globals__) as env:
                    from unittest.mock import Mock
                    book = env["Orderbook"] = Mock()
                    response = book.return_value.getresponse.return_value
                    response.read.return_value = b""
                    for upstream, expected in ((503, 503), (200, 503), (204, 204)):
                        response.status = upstream
                        self.assertEqual(request(ready), expected)
                        self.assertEqual(book.return_value.request.call_args.args[:2], ("POST", ready))
                self.assertEqual(request("/api/v1/quote"), 502)
                server.admit = None
                self.assertEqual(request("/api/v1/quote"), 502)
                self.assertEqual(request("/api/v1/version", "GET"), 502)
                self.assertEqual(request(ready), 503)
                for path, method in (("/api/v1/orders", "POST"), ("/api/v1/orders", "DELETE"),
                                     ("/api/v1/app_data/0x" + "0" * 64, "PUT")):
                    self.assertEqual(request(path, method), 503)
                self.assertEqual(request("/api/v1/quote", Origin="https://example.org"), 403)
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
