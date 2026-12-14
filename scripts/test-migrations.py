"""Run only against the isolated cluster from test-core.sh."""
import json
import os
from pathlib import Path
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


def token():
    return subprocess.check_output([binary, "admin-token"], text=True).strip()


def call(path, key="", body=None, status=200, method=None, server=port):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + key}
    req = Request(f"http://127.0.0.1:{server}/" + path, data, headers, method=method)
    try:
        res = urlopen(req, timeout=60)
    except HTTPError as exc:
        res = exc
    with res:
        assert res.status == status, (path, res.status, status)
        assert res.headers["Cache-Control"] == "no-store"
        if path.startswith(admin) and status == 200:
            assert 0 < int(res.headers["X-Admin-TTL"]) <= 900
        return json.load(res)


key = token()
schema = admin+"schema"
preview = schema+"/preview"
rollback = schema+"/rollback"
undo = rollback+"/preview"
root = Path("data/core-storage-backups")


def sql(statement):
    return subprocess.check_output(["psql", "-XAtq", expected, "-v", "ON_ERROR_STOP=1",
                                    "-c", statement], text=True).strip()


def view():
    return call(schema, key, server=replica)


draft = dict(table="migration_items", access="read", columns=[
    dict(name="id", type="integer", primary=True, auto=True)])
call(preview, app, draft, 401)
call(preview, key, dict(draft, sql="anything"), 400)
call(preview, key, dict(draft, table="not.valid"), 400)
before = view()
assert any(v["version"] == 15 and v["name"] == "studio_migrations" for v in before["core"])
plan = call(preview, key, draft)
assert not plan["before"] and plan["after"][0]["name"] == "id"
assert "GRANT SELECT" in plan["sql"] and "enable_realtime" in plan["sql"]
assert not sql("SELECT to_regclass('slb_api.migration_items')")
assert view()["history"] == before["history"]
call(schema, key, dict(draft, access="write", plan=plan["plan"]), 409)
created = call(schema, key, dict(draft, plan=plan["plan"]))
assert (root/(created["backup"]+".age")).read_bytes().startswith(b"age-encryption.org/")
event = view()["history"][0]
assert event["sql_text"] == plan["sql"] and event["backup"] == created["backup"]
call(undo, key, dict(id=event["id"]), 409)
addition = dict(table=draft["table"], columns=[dict(name="label", type="text", nullable=True)])
plan = call(preview, key, addition, method="PATCH")
assert len(plan["before"]) == 1 and len(plan["after"]) == 2
sql("ALTER TABLE slb_api.migration_items ADD COLUMN changed text")
call(schema, key, dict(addition, plan=plan["plan"]), 409, "PATCH")
plan = call(preview, key, addition, method="PATCH")
body = dict(addition, plan=plan["plan"])
# Force backup failure in the disposable workspace and check fail-closed behavior.
root.rename(root.with_suffix(".saved"))
try:
    root.touch()
    call(schema, key, body, 503, "PATCH")
    assert view()["history"][0] == event
finally:
    root.unlink(missing_ok=True)
    root.with_suffix(".saved").rename(root)
call(schema, key, body, method="PATCH")
added = view()["history"][0]
assert added["can_rollback"]
target = dict(id=added["id"])
call(undo, app, target, 401)
down = call(undo, key, target)
assert "DROP COLUMN" in down["sql"] and len(down["after"]) == 2
call(rollback, key, dict(target, plan=down["plan"]), 400)
confirmed = dict(target, plan=down["plan"], confirm="ROLLBACK")
sql("INSERT INTO slb_api.migration_items(label) VALUES('keep')")
call(rollback, key, confirmed, 409)
assert sql("SELECT label FROM slb_api.migration_items") == "keep"
sql("UPDATE slb_api.migration_items SET label=NULL; CREATE INDEX migration_label ON slb_api.migration_items(label)")
call(undo, key, target, 409)
sql("DROP INDEX slb_api.migration_label")
result = call(rollback, key, confirmed)
assert result["backup"] != added["backup"]
assert view()["history"][0]["reverts"] == added["id"]
assert sql("SELECT count(*) FROM slb_api.migration_items") == "1"
call(rollback, key, confirmed, 409)
print("Migration preview, schema drift, backup failure, data and dependency guards, rollback passed")
