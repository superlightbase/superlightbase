"""Run only against the isolated cluster from test-core.sh."""
import json
import os
from pathlib import Path
import secrets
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
        if path.startswith(admin) and status == 200:
            assert 0 < int(res.headers["X-Admin-TTL"]) <= 900
        return json.load(res)


accounts = admin + "users"
key = token()
creds = {"email": "Managed@example.test", "password": secrets.token_hex(16)}
for denied in ("", app, key[:-1] + ("a" if key[-1] != "a" else "b")):
    call(accounts, denied, status=401)
    call(accounts, denied, creds, 401)
call("rest/v1/products", key, status=401)
call(auth+"me", key, status=401)
call(accounts, key, dict(creds, password="short"), 400)
user = call(accounts, key, creds)
assert set(user) == {"id", "email"} and user["email"] == creds["email"].lower()
call(accounts, key, creds, 409)
sessions = accounts + "/" + user["id"] + "/sessions"
assert call(sessions, key) == []
login = call(auth+"login", body=creds, server=replica)
jwt = login["access_token"]
call(accounts, jwt, status=401)
logs = admin + "logs"
for denied in ("", app, jwt):
    call(logs, denied, status=401)
call("rest/v1/products?name=eq.hidden_query", app)
call("studio/query", app, {"sql":"SELECT name FROM products WHERE name='hidden_sql'"})
snapshot = call(logs, key)
assert snapshot["capacity"] == 500 and len(snapshot["entries"]) <= 500
encoded = json.dumps(snapshot)
for secret in [key, app, jwt, creds["password"], creds["email"], "hidden_query", "hidden_sql", user["id"]]:
    assert secret not in encoded
latest = snapshot["entries"][0]
assert latest["route"] == "/studio/query" and latest["status"] == 200
assert set(latest) == {"id","method","status","duration_us","route","time"}
cursor = logs+"?after="+str(latest["id"])
assert call(cursor, key)["entries"] == []
call("rest/v1/products", "", status=401)
delta = call(cursor, key)
assert not delta["reset"] and len(delta["entries"]) == 1
assert delta["entries"][0]["route"] == "/rest/v1/{table}" and delta["entries"][0]["status"] == 401
print("Admin log isolation, redaction and polling passed")

schema = admin + "schema"
pk = dict(name="id", type="bigint", primary=True, auto=True)
parent = dict(table="departments", access="write", columns=[pk, dict(name="name", type="text")])
for denied in ("", app, jwt):
    call(schema, denied, status=401)
    call(schema, denied, parent, 401)
call(schema, key, parent)
call(schema, key, parent, 409)
call(schema, key, dict(parent, table="private_data", access="private"))
call("rest/v1/private_data", app, status=404)
call(schema, key, dict(parent, table="other_private", access="private"))
fk = [dict(name="parent_id", type="bigint", reference="private_data.id", nullable=True)]
call(schema, key, dict(table="other_private", columns=fk), method="PATCH")
call(schema, key, dict(table="departments", columns=fk), 400, "PATCH")
call(schema, key, dict(parent, table="directory", access="read"))
assert call("rest/v1/directory", app) == []
call("rest/v1/directory", app, {"name": "test"}, 403)
assert call("rest/v1/departments", app, {"name":"Sales"}, 201)["id"] == 1
call("rest/v1/departments", jwt, status=404)
child = dict(table="staff", access="write", columns=[dict(pk, type="uuid"),
    dict(name="department_id", type="bigint", reference="departments.id")])
call(schema, key, child)
call("rest/v1/staff", app, {"department_id": 999}, 409)
call("rest/v1/staff", app, {"department_id": 1}, 201)
addition = dict(table="staff", columns=[dict(name="email", type="text", nullable=True)])
call(schema, key, addition, method="PATCH")
call(schema, key, addition, 409, "PATCH")
row = call("rest/v1/staff?include=departments", app, server=replica)[0]
assert row["email"] is None and row["departments"]["name"] == "Sales"
for bad in [dict(name="required",type="integer"), dict(name="other",type="unknown",nullable=True),
            dict(name="ref",type="text",nullable=True,reference="departments.id")]:
    call(schema, key, dict(table="staff",columns=[bad]),400,"PATCH")
for bad in [dict(parent, table="bad.name"),dict(parent,table="no_pk",columns=[dict(name="x",type="text")]),
            dict(parent,table="bad_ref",columns=[pk,dict(name="k",type="bigint",reference="private_data.id")])]:
    call(schema,key,bad,400)
subprocess.run(["psql", "-Xq", expected, "-v", "ON_ERROR_STOP=1", "-c", """
CREATE TABLE slb_api.shipment (
    id integer PRIMARY KEY, previous integer REFERENCES slb_api.shipment(id),
    item integer, location integer,
    FOREIGN KEY(location,item) REFERENCES slb_api.inventory(store,product)
)"""], check=True)
snapshot = call(schema,key)
pairs = [(x["column"],x["to"],x["target"]) for x in snapshot["links"] if x["from"]=="shipment"]
assert ("previous","shipment","id") in pairs
assert [pair for pair in pairs if pair[1]=="inventory"] == [
    ("location","inventory","store"),("item","inventory","product")]
assert not any(x["from"]=="notes" for x in snapshot["links"])
catalog = {item["name"]:item for item in snapshot["tables"]}
assert catalog["staff"]["columns"][1]["reference"] == "departments.id"
assert len(catalog["staff"]["columns"]) == 3
assert "bad_ref" not in catalog and "no_pk" not in catalog
# A conflicting default grant must roll the entire CREATE back.
psql = ["psql", "-Xq", os.environ["SLB_DATABASE_URL"], "-v", "ON_ERROR_STOP=1", "-c"]
subprocess.run(psql + ["ALTER DEFAULT PRIVILEGES IN SCHEMA slb_api GRANT SELECT ON TABLES TO PUBLIC"], check=True)
try:
    call(schema, key, dict(parent, table="unexpected", access="private"), 409)
    assert not any(t["name"] == "unexpected" for t in call(schema,key)["tables"])
finally:
    subprocess.run(psql + ["ALTER DEFAULT PRIVILEGES IN SCHEMA slb_api REVOKE SELECT ON TABLES FROM PUBLIC"], check=True)
print("Studio schema access, identity, UUID, nullable columns and references passed")

found = call(accounts+"?search=MANAGED", key, server=replica)["users"]
assert len(found) == 1 and found[0]["active"] == 1
assert set(found[0]) == {"email", "id", "created_at", "active", "verified", "mfa"}
assert call(accounts+"?offset=20", key)["users"] == []
# Populate only the isolated test cluster to exercise the page boundary.
subprocess.run(["psql", "-Xq", os.environ["SLB_DATABASE_URL"], "-c",
                """INSERT INTO slb_auth.users(email, salt, argon2id_v1)
                   SELECT 'page-'||i||'@example.test', decode(repeat('00',16),'hex'), decode(repeat('00',32),'hex')
                   FROM generate_series(1,21) i"""], check=True)
first = call(accounts+"?search=page-", key)
last = call(accounts+"?search=page-&offset=20", key)
assert len(first["users"]) == 20 and first["more"]
assert len(last["users"]) == 1 and not last["more"]
assert last["users"][0]["id"] not in {item["id"] for item in first["users"]}
active = call(sessions, key)
assert len(active) == 1 and active[0]["id"] == login["user"]["session_id"]
assert set(active[0]) == {"id","created_at","expires_at","current"}
target = sessions + "/" + active[0]["id"]
call(target, jwt, method="DELETE", status=401)
other = target.replace(user["id"], "00000000-0000-0000-0000-000000000000")
assert not call(other, key, method="DELETE")["revoked"]
call(auth+"me", jwt)
assert call(target, key, method="DELETE")["revoked"]
call(auth+"me", jwt, status=401, server=replica)
call(auth+"refresh", body={"refresh_token": login["refresh_token"]}, status=401)
assert call(sessions, key) == []
call(admin+"token", key, method="DELETE")
call(accounts, key, status=401, server=replica)
expired = token()
subprocess.run(["psql", "-Xq", os.environ["SLB_DATABASE_URL"], "-c",
                "UPDATE slb_auth.studio_admin_tokens SET expires_at=now()"], check=True)
call(accounts, expired, status=401)
print("Studio admin isolation, creation, session ownership, revocation and expiry passed")
