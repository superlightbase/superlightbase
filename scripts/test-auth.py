"""Exercise user sessions against two Core processes sharing a private database."""
from concurrent.futures import ThreadPoolExecutor
import json
from urllib.parse import urlencode
from pathlib import Path
import secrets
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

port, replica = sys.argv[1:]
app = json.loads(Path("slb.json").read_text())["api_key"]


def call(path, token="", body=None, status=200, method=None, server=port):
    url = f"http://127.0.0.1:{server}/{path}"
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + token}
    try:
        response = urlopen(Request(url, data, headers, method=method), timeout=8)
    except HTTPError as exc:
        response = exc
    with response:
        if status is None:
            assert response.status in (200, 401)
            if response.status == 401:
                return None
        else:
            assert response.status == status, (path, response.status, status)
        return json.load(response)


auth = "auth/v1/"
notes = "rest/v1/notes"
alice = {"email": "Alice@example.test", "password": secrets.token_hex(16)}
bob = {"email": "bob@example.test", "password": secrets.token_hex(16)}
call(auth+"signup", "", alice, 401)
call(auth+"signup", app, dict(alice, password="short"), 400)
a = call(auth+"signup", app, alice)
call(auth+"signup", app, dict(alice, email=alice["email"].lower()), 409)
b = call(auth+"signup", app, bob)
call(auth+"login", "", dict(alice, password=bob["password"]), 401)
second = call(auth+"login", "", alice)
ta, tb = a["access_token"], b["access_token"]
assert call(auth+"me", ta, server=replica)["id"] == a["user"]["id"]
call(auth+"me", ta+"bad", status=401)
call(auth+"me", app, status=401)
call(notes, app, status=404)
call("rest/v1/products", ta, status=404)
call("rest/v1/rpc/sell", ta, {}, 404)
note = call(notes, ta, {"body":"private"}, 201)

def query(token, sql, status=200):
    return call("studio/query", token, {"sql": sql}, status)

query("", "select * from products", 401)
query(app, "select * from notes", 404)
query(ta, "select * from products", 404)
query(app, "select * from private_table", 404)
assert query(ta, "SELECT body FROM slb_api.notes WHERE body = 'private';") == {
    "columns": ["body"], "rows": [{"body": "private"}]}
assert query(tb, "select * from notes")["rows"] == []
assert query(app, "select count(*) from inventory")["rows"] == [{"count": 1}]
assert query(app, "select product, qty from inventory where store=1 and qty>=1 order by qty desc limit 1 offset 0")["rows"] == [{"product": 1, "qty": 3}]
for sql in ["delete from products", "select * from products; select * from products",
            "select * from products limit 101", "select * from slb_auth.users",
            "select * from products where name = current_user", "select bogus from products"]:
    query(app, sql, 400)
print("Studio SELECT, authentication and row isolation passed")
assert note["owner_id"] == a["user"]["id"]
item = notes+"?id=eq."+note["id"]
call(item, tb, {"body":"edit"}, 404, "PATCH")
call(item, tb, status=404, method="DELETE")
call(item, ta, {"owner_id":b["user"]["id"]}, 403, "PATCH")
call(notes, tb, {"body":"foreign","owner_id":a["user"]["id"]}, 403)
for token, expected in [(ta,[note]),(tb,[]),(ta,[note])]:
    assert call(notes, token) == expected
    assert call(notes + "?" + urlencode({"page.after": json.dumps({"id":"00000000-0000-0000-0000-000000000000"})}), token) == expected
    assert call("rest/v1/rpc/note_count", token, {}) == {"count":len(expected)}
sessions = call(auth+"sessions", ta)
assert len(sessions)==2 and sum(s["current"] for s in sessions)==1
remote = auth+"sessions/"+second["user"]["session_id"]
call(remote, tb, method="DELETE")
call(auth+"me", second["access_token"])
call(remote, ta, method="DELETE")
call(auth+"me", second["access_token"], status=401)
call(auth+"refresh", body={"refresh_token":second["refresh_token"]}, status=401)
old = {"refresh_token":a["refresh_token"]}
rotated = call(auth+"refresh", body=old, server=replica)
assert rotated["refresh_token"] != old["refresh_token"]
assert rotated["access_token"] != ta
call(auth+"me", rotated["access_token"])
call(auth+"refresh", body=old, status=401)
call(auth+"me", rotated["access_token"], status=401)
call(auth+"refresh", body={"refresh_token":rotated["refresh_token"]}, status=401)
call(auth+"logout", tb, {})
call(auth+"me", tb, status=401, server=replica)
call(auth+"refresh", body={"refresh_token":b["refresh_token"]}, status=401)
race = call(auth+"login", "", alice)


def rotate(server):
    return call(auth+"refresh", body={"refresh_token":race["refresh_token"]}, server=server, status=None)


with ThreadPoolExecutor(2) as pool:
    results = list(pool.map(rotate, [port,replica]))
winner, = [result for result in results if result]
call(auth+"me", winner["access_token"], status=401)
print("Auth, session revocation, concurrent rotation and RLS passed")
