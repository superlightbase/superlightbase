"""Create synthetic users only in the private load-test project."""
import http.client
import json
from pathlib import Path
import secrets
import os
from contextlib import ExitStack
import time

work = Path.cwd()
if work.parent != Path("/tmp").resolve() or not work.name.startswith("slb-load.") or not Path("project").read_text().startswith("slbload"):
    raise SystemExit("Expected an isolated benchmark directory")
app = Path("deploy/secrets/api_key").read_text().strip()
with ExitStack() as stack:
    f = stack.enter_context(open("sessions", "x"))
    rotation = None
    if os.environ.get("SLB_LOAD_ENDURANCE") == "1":
        rotation = stack.enter_context(open("rotation", "x"))
    for i in range(100):
        profile = {"email": secrets.token_hex(12)+"@example.test", "password": secrets.token_urlsafe(24)}
        while True:
            conn = http.client.HTTPConnection("127.0.0.1", 28090, timeout=12)
            conn.request("POST", "/auth/v1/signup", json.dumps(profile),
                         {"Content-Type": "application/json", "Authorization": "Bearer "+app})
            res = conn.getresponse()
            data = json.load(res)
            conn.close()
            if res.status == 429:
                time.sleep(1)
                continue
            if res.status != 200:
                raise SystemExit(f"signup failed {res.status}")
            print(data["access_token"], file=f, flush=True)
            if rotation:
                print(json.dumps({"refresh_token": data["refresh_token"],
                                  "user": {"id": data["user"]["id"]}}), file=rotation)
            break
        time.sleep(0.9)
print("100 identities ready")
