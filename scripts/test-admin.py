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
found = call(accounts+"?search=MANAGED", key, server=replica)["users"]
assert len(found) == 1 and found[0]["active"] == 1
assert set(found[0]) == {"email", "id", "created_at", "active"}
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
