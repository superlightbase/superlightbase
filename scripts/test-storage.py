"""Storage integration tests, for the disposable test-core.sh cluster only."""
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

port, replica, binary = sys.argv[1:]
work = Path.cwd()
expected = f"host=/tmp/{work.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (not work.name.startswith("slb-core.") or work.parent != Path("/tmp").resolve()
        or os.environ.get("SLB_DATABASE_URL") != expected or not (work / "pg/postmaster.pid").exists()):
    raise SystemExit("Run with test-core.sh")
admin = subprocess.check_output([binary, "admin-token"], text=True).strip()
app = json.loads(Path("slb.json").read_text())["api_key"]
root = Path("data/core-storage")
base = "/studio/admin/storage"
bucket = base + "/reports"
files = bucket + "/files"
api = "/storage/v1/reports/files"


def call(path, key=admin, method="GET", data=None, status=200, name=None, server=port):
    headers = {"Authorization": "Bearer " + key}
    if name is not None:
        headers["X-File-Name"] = quote(name, safe="")
    if isinstance(data, dict):
        headers["Content-Type"] = "application/json"
        data = json.dumps(data).encode()
    req = Request("http://127.0.0.1:" + server + path, data, headers, method=method)
    try:
        res = urlopen(req, timeout=10)
    except HTTPError as exc:
        res = exc
    with res:
        assert res.status == status, (path, res.status, status)
        if res.headers.get_content_type() == "application/octet-stream":
            assert res.headers.get_content_disposition() == "attachment"
            assert res.headers["X-Content-Type-Options"] == "nosniff"
            return res.read()
        return json.load(res)


s3 = os.environ.get("SLB_TEST_S3") == "1"
assert call(base)["backend"] == ("s3" if s3 else "local")
call(base, app, status=401)
call(base, method="POST", data={"name": "reports"})
call(base, method="POST", data={"name": "reports"}, status=409)
call(base, method="POST", data={"name": "bad/name"}, status=400)
assert call(base)["buckets"][0]["access"] == "private"
call(api, app, status=403)
call(api, "", status=401)
for name in ["../path", "dir/file", "file\\name", "bad\nname", ".", ""]:
    call(files, method="POST", data=b"x", name=name, status=400)
call(files, method="POST", data=b"", name="empty", status=400)
# Send only the headers. A compliant server rejects this request before 100 Continue.
conn = HTTPConnection("127.0.0.1", int(port), timeout=5)
conn.request("POST", files, headers={"Expect":"100-continue", "X-File-Name":"large",
    "Content-Length":str(8 * 1024 * 1024 + 1), "Authorization":"Bearer " + admin})
assert conn.getresponse().status == 413
conn.close()
payload = b"\x00\xffHello Studio\n"
filename = "Laporan + café.pdf"
obj = call(files, method="POST", data=payload, name=filename, status=201)
assert obj["sha256"] == hashlib.sha256(payload).hexdigest()
assert obj["size"] == len(payload) and obj["name"] == filename
call(files, method="POST", data=b"other", name=filename, status=409)
assert list(root.iterdir()) == ([] if s3 else [root / obj["id"]])
item = "/" + obj["id"]
if s3:
    assert call(base)["files"][0]["backend"] == "s3"
    call(files+item, server=replica, status=503)
    call(files+item, server=replica, method="DELETE", status=503)
    assert call(files+item) == payload
    local = call(files, method="POST", name="local", data=payload, server=replica, status=201)
    local_path = files + "/" + local["id"]
    assert call(local_path) == payload
    call(local_path, method="DELETE")
    print("Mixed S3/local reads and unavailable target protection passed")
else:
    assert call(files+item, server=replica) == payload
call(bucket, method="DELETE", status=409)
call(bucket, method="PATCH", data={"access":"read"})
assert call(api + item, app) == payload
call(api, app, "POST", b"x", 403, "blocked")
call(files+item, method="PATCH", data={"restricted": True})
assert call(api, app)["files"] == []
call(api+item, app, status=404)
assert call(files+item) == payload
call(bucket, method="PATCH", data={"access":"upload"})
second = call(api, app, "POST", b"file", 201, "app.txt")
assert len(call(api, app)["files"]) == 1
assert len(call(base+"?bucket=reports&q=laporan")["files"]) == 1
call(files+item, method="PATCH", data={"restricted": False})
assert call(api+item, app) == payload
call(bucket, method="PATCH", data={"access":"private"})
call(api+item, app, status=403)
call(files+item, method="DELETE")
call(files+"/"+second["id"], method="DELETE")
assert not list(root.iterdir())
call(bucket, method="DELETE")
assert not call(base)["buckets"]
call("/studio/admin/token", method="DELETE")
print("Storage round trip, duplicate prevention, size, access and cleanup passed")
