"""Probe the private loopback services from the same network namespace."""

import json
import re
import sys
from http.client import HTTPConnection


def check(revision, *, signed=True):
    for port, route in (
        (18891, "/healthz"),
        (18892, "/healthz"),
        (19099, "/healthz"),
        (19599, "/liveness"),
        (19599, "/ready"),
        (19292, "/liveness"),
        (19292, "/ready"),
        (18099, "/api/v1/version"),
    ):
        if port == 19292 and not signed:
            continue
        client = HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            client.request("GET", route)
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError(f"unhealthy service on {port}{route}")
            if port == 19099 and json.loads(response.read(4096)).get("ok") is not True:
                raise RuntimeError("driver not ready")
            if port == 18099 and response.read(128).strip() != revision.encode():
                raise RuntimeError("orderbook revision mismatch")
        finally:
            client.close()


if __name__ == "__main__":
    if len(sys.argv) != 2 or not re.fullmatch("[0-9a-f]{40}", sys.argv[1]):
        raise SystemExit("Pass the full release commit to check readiness")
    check(sys.argv[1])
