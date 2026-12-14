"""Measure HTTPS + PostgreSQL health latency from a trusted client."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import math
import ssl
import time

parser = argparse.ArgumentParser()
parser.add_argument("host", help="Host in the gateway certificate")
parser.add_argument("--ca", default="deploy/ca.crt")
parser.add_argument("--workers", type=int, choices=range(1, 17), default=4)
parser.add_argument("--requests", type=int, default=250, help="Requests per worker")
args = parser.parse_args()
if not 1 <= args.requests <= 5000:
    parser.error("Use 1-5000 requests per worker")
ctx = ssl.create_default_context(cafile=args.ca)


def metrics():
    conn = http.client.HTTPConnection("127.0.0.1", 18090, timeout=5)
    try:
        conn.request("GET", "/metrics")
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError("Studio metrics unavailable. Check the SSH tunnel.")
        return json.load(response)
    finally:
        conn.close()


def run(count):
    conn = http.client.HTTPSConnection(args.host, 8443, timeout=8, context=ctx)
    results = []
    try:
        for _ in range(count):
            start = time.monotonic()
            conn.request("GET", "/health")
            response = conn.getresponse()
            if response.status != 200 or json.load(response)["status"] != "ok":
                raise RuntimeError("Core is not healthy")
            results.append(1000 * (time.monotonic() - start))
        return results
    finally:
        conn.close()


run(10)
before = metrics()
start = time.monotonic()
with ThreadPoolExecutor(args.workers) as pool:
    timings = sorted(t for batch in pool.map(run, [args.requests]*args.workers) for t in batch)
elapsed = time.monotonic() - start
after = metrics()
cpu = after["cpu_seconds_total"] - before["cpu_seconds_total"]
if cpu < 0:
    raise RuntimeError("Core restarted during the test")
print(json.dumps(dict(endpoint="GET /health", workers=args.workers, requests=len(timings),
                      seconds=round(elapsed, 3), requests_per_second=round(len(timings)/elapsed, 2),
                      p50_ms=round(timings[math.ceil(len(timings)*.50)-1], 2),
                      p95_ms=round(timings[math.ceil(len(timings)*.95)-1], 2),
                      core_cpu_one_core_percent=round(100*cpu/elapsed, 2),
                      core_heap_mib_after=round(after["heap_bytes"]/1048576, 2)), indent=2))
