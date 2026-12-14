"""Run only against the isolated cluster from test-core.sh."""
import json
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import subprocess
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

port, replica, binary = sys.argv[1:]
work = Path.cwd()
expected = f"host=/tmp/{work.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (not work.name.startswith("slb-core.") or work.parent != Path("/tmp").resolve()
        or os.environ.get("SLB_DATABASE_URL") != expected or not (work / "pg/postmaster.pid").exists()):
    raise SystemExit("Requires the isolated cluster from scripts/test-core.sh")
app = json.loads(Path("slb.json").read_text())["api_key"]
admin = "studio/admin/"
auth = "auth/v1/"


def token():
    return subprocess.check_output([binary, "admin-token"], text=True).strip()


def call(path, key="", body=None, status=200, method=None, server=port):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + key}
    req = Request(f"http://127.0.0.1:{server}/" + path, data, headers, method=method)
    try:
        res = urlopen(req, timeout=8)
    except HTTPError as exc:
        res = exc
    with res:
        assert res.status == status, (path, res.status, status)
        assert res.headers["Cache-Control"] == "no-store"
        if status == 429:
            assert 1 <= int(res.headers["Retry-After"]) <= 60
        if path.startswith(admin) and status == 200:
            assert 0 < int(res.headers["X-Admin-TTL"]) <= 900
        return json.load(res)


security = admin+"security"
actions = security+"/keys/"
key = token()
api = "rest/v1/products"
call(security,app,status=401)
call(actions+"create",app,{"name":"test","rpm":1},401)
overview = call(security,key)
original = overview["keys"][0]
assert original["configured"] and not original["revoked_at"]
inventory = next(t for t in overview["tables"] if t["name"]=="inventory")
assert inventory["enabled"] and any(p["name"]=="store_filter" for p in inventory["policies"])
for bad in [{"name":"  ","rpm":1},{"name":"app","rpm":-1},{"name":"test","rpm":100001}]:
    call(actions+"create",key,bad,400)
created = call(actions+"create",key,{"name":"POS demo","rpm":2})
secret = created["key"]
call(security,secret,status=401)
call(api,secret)
call(api,secret,server=replica)
call(api,secret,status=429)
call("storage/v1/reports/files",secret,status=429,server=replica)
call("auth/v1/signup",secret,{},429)
call(api,app)
call(actions+"limit",key,{"id":created["id"],"rpm":4})


def probe(i):
    server = (port, replica)[i % 2]
    req = Request(f"http://127.0.0.1:{server}/"+api, headers={"Authorization":"Bearer "+secret})
    try:
        with urlopen(req, timeout=8) as response:
            return response.status
    except HTTPError as exc:
        return exc.code


with ThreadPoolExecutor(max_workers=8) as pool:
    results = list(pool.map(probe, range(12)))
assert results.count(200)==4 and results.count(429)==8, results
call(actions+"limit",key,{"id":created["id"],"rpm":0})
call(api,secret,server=replica)
rotated = call(actions+"rotate",key,{"id":created["id"]})
call(actions+"rotate",key,{"id":created["id"]},409)
call(api,secret,status=401,server=replica)
call(api,rotated["key"],server=replica)
call(actions+"revoke",key,{"id":rotated["id"]},server=replica)
call(api,rotated["key"],status=401)
state = call(security,key,server=replica)
assert any(e["route"].endswith("keys/rotate") and e["status"]==200 for e in state["events"]),state["events"][:5]
for raw in [app,key,secret,rotated["key"]]:
    assert raw not in json.dumps(state)
    assert raw not in json.dumps(call(admin+"logs",key))
call(actions+"revoke",key,{"id":original["id"]})
call(api,app,status=401,server=replica)
call(admin+"token",key,method="DELETE")
print("Security: key isolation, shared limits, rotation, revocation, RLS and audit passed")
