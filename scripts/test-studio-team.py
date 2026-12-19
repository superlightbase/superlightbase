"""Run only inside test-core.sh with a disposable owner and two test servers."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

first, second, binary = sys.argv[1:]
assert os.getcwd().startswith(("/private/tmp/slb-core.", "/tmp/slb-core."))
assert "host=/tmp/slb-core." in os.environ["SLB_DATABASE_URL"]
owner = "owner@example.test"
password = secrets.token_urlsafe(24)
member = "member@example.test"
other = secrets.token_urlsafe(24)
subprocess.run([binary, "studio-admin", owner, "--reset"], input=password, text=True, check=True)


def call(client, path, data=None, status=200, method=None):
    port, cookie = client
    base = "http://127.0.0.1:" + port
    req = Request(base + "/studio/" + path, method=method, headers={
        "X-SLB-Studio": "1", "Content-Type": "application/json", "Origin": base, "Cookie": cookie
    }, data=json.dumps(data).encode() if data is not None else None)
    for attempt in range(3):
        try:
            response = urlopen(req, timeout=6)
        except HTTPError as exc:
            response = exc
        if response.status != 429:
            break
        time.sleep(6.1)
    assert response.status == status, (path, response.status, status)
    if path == "session" and status == 200:
        return port, response.headers["Set-Cookie"].split(";")[0]
    return json.load(response)


def login(email=owner, secret=password, code="", status=200, port=second):
    return call((port, ""), "session", dict(email=email, password=secret, code=code), status)


def change(client, action, status=200, current=password, **fields):
    return call(client, "admin/account", dict(action=action, current=current, **fields), status)


def account(client):
    return call(client, "admin/account")


admin = login()
assert account(admin)["role"] == "owner"
change(admin, "profile", name="Studio", email=owner)
assert account(admin)["name"] == "Studio"
change(admin, "create", email=member, password=other, role="viewer")
uid = account(admin)["members"][0]["id"]
viewer = login(member, other)
call(viewer, "overview")
call(viewer, "admin/storage/usage")
call(viewer, "admin/users", status=403)
call(viewer, "admin/logs", status=403)
call(viewer, "admin/schema", {}, 403)
change(viewer, "role", 403, other, id=uid, role="owner")
change(admin, "role", id=uid, role="developer")
call(viewer, "overview", status=401)
dev = login(member, other)
call(dev, "admin/schema")
call(dev, "admin/logs")
call(dev, "admin/storage", status=403)
call(dev, "admin/schema", {}, 403, "PATCH")
change(admin, "role", id=uid, role="admin")
manager = login(member, other)
call(manager, "admin/users")
change(manager, "remove", 403, other, id=uid)
change(admin, "remove", id=uid)
call(manager, "overview", status=401)
assert not account(admin)["members"]
another = login()
sessions = account(admin)["sessions"]
change(admin, "revoke", id=next(s["id"] for s in sessions if not s["current"]))
call(another, "overview", status=401)
assert len(account(admin)["sessions"]) == 1
key = change(admin, "enroll")["secret"]
def otp(step):
    mac = hmac.digest(base64.b32decode(key), struct.pack(">Q", step), hashlib.sha1)
    offset = mac[-1] & 15
    return str((int.from_bytes(mac[offset:offset+4], "big") & 0x7fffffff) % 1000000).zfill(6)


step = int(time.time()) // 30
code = otp(step)
codes = change(admin, "confirm", code=code)["codes"]
assert len(set(codes)) == 8 and account(admin)["mfa"]
assert login(status=202)["challenge"] == "totp"
login(code=code, status=401, port=first)
fresh = login(code=otp(max(step + 1, int(time.time()) // 30)), port=first)
assert account(fresh)["mfa"]
restored = login(code=codes[0], port=first)
assert account(restored)["remaining"] == 7
login(code=codes[0], status=401, port=first)
change(admin, "disable", code=codes[1])
call(restored, "overview", status=401)
assert not account(admin)["mfa"]
change(admin, "password", password=other)
call(admin, "admin/token", method="DELETE")
login(status=401, port=first)
assert account(login(secret=other))["name"] == "Studio"
print("Studio roles, device revocation, profile, password, TOTP and recovery passed")
