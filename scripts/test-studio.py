"""Check the embedded application and its local, read-only summary."""
import json
import secrets
import subprocess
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



binary = sys.argv[2]
email = "operator@example.test"
password = secrets.token_urlsafe(24)
headers = {"X-SLB-Studio":"1", "Content-Type":"application/json", "Origin":base}


def setup(secret, reset=False):
    cmd = [binary, "studio-admin", email] + (["--reset"] if reset else [])
    return subprocess.run(cmd, text=True, input=secret, capture_output=True).returncode


def call(path, status=200, method="GET", body=None, **extra):
    req = Request(base + "/studio/" + path, method=method, headers={**headers, **extra},
                  data=json.dumps(body).encode() if body else None)
    try:
        response = urlopen(req, timeout=5)
    except HTTPError as error:
        response = error
    assert response.status == status, (method, path, response.status)
    return response


def login():
    res = call("session", 200, "POST", dict(email=email, password=password))
    cookie = res.headers["Set-Cookie"]
    assert "HttpOnly" in cookie and "SameSite=Strict" in cookie and "Path=/studio" in cookie
    assert json.load(res) == {"ok": True}
    headers["Cookie"] = cookie.split(";")[0]


for path in ("overview", "live", "session", "admin/users"):
    call(path, 401)
assert set(json.load(call("catalog"))) == {"tables"}
assert setup("short") != 0
assert setup(password) == 0
assert setup(password) != 0
call("session", 401, "POST", dict(email=email, password="invalid"))
login()
call("admin/users")
usage = json.load(call("admin/storage/usage"))
assert "bucket" not in usage and usage["local"]["size"] == 0
call("admin/users", 401, **{"X-SLB-Studio":""})
call("admin/token", 401, "DELETE", Origin="http://127.0.0.1:1")
call("admin/users", 401, Authorization="Bearer invalid")
summary = json.load(call("overview"))
assert set(summary) == {"name", "size", "users", "sessions", "postgres", "tables"}
tables = {item["name"]: item for item in summary["tables"]}
assert set(tables) == {"categories", "products", "notes", "inventory"}
assert tables["notes"]["rls"] and not tables["notes"]["app"]
assert tables["products"]["app"] and tables["products"]["columns"][0]["generated"]
assert [c["name"] for c in tables["inventory"]["columns"] if c["primary"]] == ["store", "product"]
assert [c["name"] for c in tables["products"]["columns"] if c["nullable"]] == ["category_id"]
point = json.load(call("live"))["history"][-1]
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
call("admin/token", 200, "DELETE")
call("session", 401)
login()
assert setup(secrets.token_urlsafe(24), reset=True) == 0
call("admin/users", 401)
call("session", 401, "POST", dict(email=email, password=password))
print("Studio passed")
