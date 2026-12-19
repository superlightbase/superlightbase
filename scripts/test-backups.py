"""Backup round trip in the disposable PostgreSQL cluster from test-core.sh."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

port, binary = sys.argv[1:]
work = Path.cwd()
dsn = f"host=/tmp/{work.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (not work.name.startswith("slb-core.") or work.parent != Path("/tmp").resolve()
        or os.environ.get("SLB_DATABASE_URL") != dsn or not (work / "pg/postmaster.pid").exists()):
    raise SystemExit("Run with test-core.sh")
token = subprocess.check_output([binary, "admin-token"], text=True).strip()
s3 = os.environ.get("SLB_TEST_S3") == "1"
root = Path("data/core-storage-backups")


def call(path="backups", method="GET", body=None, status=200, key=token):
    headers = {"Authorization":"Bearer "+key, "Content-Type":"application/json"}
    if isinstance(body,bytes):
        headers.update({"Content-Type":"application/octet-stream","X-File-Name":"sample.txt"})
    elif body is not None:
        body = json.dumps(body).encode()
    req = Request(f"http://127.0.0.1:{port}/studio/admin/"+path,body,headers,method=method)
    try:
        r = urlopen(req,timeout=10)
    except HTTPError as e:
        r = e
    with r:
        assert r.status == status, (path,r.status,r.read())
        return json.load(r)


def run(action,archive="",remote=False,fail=False):
    call("backups","POST",{"action":action,"id":archive,"s3":remote,"confirm":"PULIHKAN"},202)
    for _ in range(300):
        job = call()["job"]
        if not job["running"]:
            assert bool(job.get("error")) == fail, job
            return job
        time.sleep(.2)
    raise AssertionError("job timeout")


call(key=json.loads(Path("slb.json").read_text())["api_key"],status=401)
call("backups","POST",{"action":"restore","id":"../bad"},400)
call("backups/schedule","PUT",{"at":"25:00"},400)
future = time.strftime("%H:%M",time.localtime(time.time()+3600))
call("backups/schedule","PUT",{"at":future})
assert call()["schedule"]["at"] == future
call("backups/schedule","PUT",{"at":""})
call("storage","POST",{"name":"backupsample"})
payload = b"Superlightbase backup test fixture"
files = "storage/backupsample/files"
obj = call(files,"POST",payload,201)
aid = run("create",remote=s3)["id"]
# Archives created within the same second sort by their random suffix.
def archive_info():
    return next(item for item in call()["items"] if item["id"] == aid)


item = archive_info()
assert item["id"] == aid and item["size"]>0 and item["s3"] == s3, (aid, item, s3)
call("backups","POST",{"action":"restore","id":aid},400)
run("verify",aid)
call(files+"/"+obj["id"],"DELETE")
archive = root/(aid+".age")
data = archive.read_bytes()
if s3:
    archive.unlink()
    assert not archive_info()["local"]
db = run("restore",aid,remote=s3)["database"]
assert db.startswith("slb_restore_")
assert (root/db/obj["id"]).read_bytes() == payload
sql = "SELECT (SELECT count(*) FROM slb.sales), (SELECT target FROM slb_storage.files), (SELECT count(*) FROM slb_auth.studio_admin_tokens), (SELECT count(*) FROM slb_auth.sessions), (SELECT count(*) FROM slb_auth.signing_key), (SELECT count(*) FROM slb_auth.app_keys), (SELECT count(*) FROM slb_auth.studio_admins)"
out = subprocess.check_output(["psql","-XAt",dsn.replace("dbname=postgres","dbname="+db),"-c",sql],text=True)
assert out.strip()=="10|local|0|0|0|0|0",out
assert not call("storage")["files"]
assert payload not in data and data.startswith(b"age-encryption.org/")
archive.write_bytes(data[:-1])
run("verify",aid,fail=True)
archive.write_bytes(data)
call("storage/backupsample","DELETE")
call("token","DELETE")
print("Backup, schedule settings, verification, corruption rejection and isolated restore passed")
