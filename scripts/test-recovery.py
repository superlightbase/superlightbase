"""Exercise recovery only in the private test-core.sh workspace."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

port, binary, stage = sys.argv[1:]
root = Path.cwd()
dsn = f"host=/tmp/{root.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (root.parent != Path("/tmp").resolve() or not root.name.startswith("slb-core.")
        or os.environ.get("SLB_DATABASE_URL") != dsn or not (root/"original").exists()):
    raise SystemExit("Requires test-core.sh")
base = "http://127.0.0.1:" + port
remote = os.environ.get("SLB_TEST_S3") == "1"


def wait_for(component, expected):
    deadline = time.monotonic() + 22
    while True:
        try:
            res = urlopen(base + "/studio/readiness", timeout=4)
        except HTTPError as err:
            res = err
        with res:
            data = json.load(res)
            if data.get(component) == expected:
                good = expected == "ok"
                assert res.status == (200 if good else 503), data
                assert data["s3"] == ("ok" if remote else "disabled"), data
                result = subprocess.run([binary, "healthcheck", "--port", port, "--deep"],
                                        capture_output=True, timeout=5)
                assert (result.returncode == 0) == good
                return
        if time.monotonic() > deadline:
            raise AssertionError(data)
        time.sleep(.25)


if stage == "down":
    wait_for("database", "unavailable")
    print("PostgreSQL outage detected")
    sys.exit()

wait_for("status", "ok")
token = subprocess.check_output([binary, "admin-token"], text=True).strip()
files = "storage/recovery/files"
payload = b"recovery fixture"


def admin(path, body=None, method=None):
    headers = {"Authorization":"Bearer " + token}
    if body == payload:
        headers.update({"Content-Type":"application/octet-stream","X-File-Name":"fixture.txt"})
    elif body:
        headers["Content-Type"] = "application/json"
        body = json.dumps(body).encode()
    with urlopen(Request(base + "/studio/admin/" + path, body, headers, method=method), timeout=10) as res:
        return res.read()


if stage == "prepare":
    admin("storage", {"name":"recovery"})
    obj = json.loads(admin(files, payload))
    Path("recovery.id").write_text(obj["id"])
    folder = Path("data/core-storage")
    hidden = folder.with_name("hidden-storage")
    folder.rename(hidden)
    try:
        wait_for("local","unavailable")
        headers = {"Authorization":"Bearer " + token, "X-Storage-Backend":"local",
                   "Content-Type":"application/octet-stream", "X-File-Name":"detached.txt"}
        req = Request(base + "/studio/admin/" + files, payload, headers)
        try:
            urlopen(req, timeout=5)
        except HTTPError as err:
            assert err.code == 503
        else:
            raise AssertionError("Upload accepted into detached directory")
        if not remote:
            try:
                admin(files + "/" + obj["id"], method="DELETE")
            except HTTPError as err:
                assert err.code == 503
            else:
                raise AssertionError("Delete accepted on detached directory")
        with urlopen(base + "/health", timeout=4) as res:
            assert res.status == 200
    finally:
        hidden.rename(folder)
    wait_for("status","ok")
    print("Local directory loss and recovery detected")
elif stage not in ("db", "core"):
    raise SystemExit("Unknown stage")
assert admin(files + "/" + Path("recovery.id").read_text()) == payload
if stage == "core":
    admin(files + "/" + Path("recovery.id").read_text(), method="DELETE")
    admin("storage/recovery", method="DELETE")
print("File and PostgreSQL metadata verified", stage)
