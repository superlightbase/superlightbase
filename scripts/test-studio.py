"""Check the embedded application and its local, read-only summary."""
import json
import re
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

base = "http://127.0.0.1:" + sys.argv[1]
with urlopen(base + "/", timeout=5) as response:
    html = response.read().decode()
    assert "Superlightbase Studio" in html
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]
    assert "img-src 'self' data:" in response.headers["Content-Security-Policy"]
assets = re.findall(r'"(/assets/[^"]+)"', html)
assert any(url.endswith(".js") for url in assets)
for url in assets:
    assert urlopen(base + url, timeout=5).read(1)
summary = json.load(urlopen(base + "/studio/overview", timeout=5))
assert set(summary) == {"name", "size", "users", "sessions", "postgres", "tables"}
tables = {item["name"]: item for item in summary["tables"]}
assert set(tables) == {"categories", "products", "notes", "inventory"}
assert tables["notes"]["rls"] and not tables["notes"]["app"]
assert tables["products"]["app"] and tables["products"]["columns"][0]["generated"]
assert [c["name"] for c in tables["inventory"]["columns"] if c["primary"]] == ["store", "product"]
assert [c["name"] for c in tables["products"]["columns"] if c["nullable"]] == ["category_id"]
point = json.load(urlopen(base + "/studio/live", timeout=5))["history"][-1]
assert point["bytes"] > 0 and point["cpu_pct"] >= 0 and point["rps"] >= 0
metrics = json.load(urlopen(base + "/metrics", timeout=5))
assert all(metrics["transaction_queue"][k] >= 0 for k in ("wait_count", "wait_ms", "waiting"))
assert 0 <= metrics["api"]["samples"] <= 512 and metrics["api"]["p95_ms"] >= 0
assert all(metrics[k] >= 0 for k in ("db_idle", "db_wait_count", "db_wait_ms"))
try:
    urlopen(Request(base + "/studio/overview", headers={"Host": "other.invalid"}), timeout=5)
except HTTPError as error:
    assert error.code == 403
else:
    raise AssertionError("Non-local host accepted")
try:
    urlopen(Request(base + "/studio/readiness", headers={"Host": "other.invalid"}), timeout=5)
except HTTPError as error:
    assert error.code == 403
else:
    raise AssertionError("Non-local readiness exposed")
print("Studio passed")
