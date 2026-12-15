"""Exercise service loss only in a disposable stack created by prepare.sh."""
import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

root = Path.cwd()
if not re.fullmatch(r"/tmp/slb-load\.[a-zA-Z0-9]{8}", str(root)):
    raise SystemExit("Requires an isolated benchmark directory")
project = "slbload" + root.suffix[1:].lower()
if (root / "project").read_text().strip() != project:
    raise SystemExit("Unexpected Compose project")
if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
    raise SystemExit("Requires local Docker")


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def container(service):
    cid = docker("compose", "-p", project, "ps", "-q", service)
    if not re.fullmatch("[0-9a-f]{12,64}", cid):
        raise SystemExit("Expected exactly one running service")
    for key, expected in (("project", project), ("service", service),
                          ("project.working_dir", str(root))):
        label = 'com.docker.compose.' + key
        if docker("inspect", "-f", '{{index .Config.Labels "' + label + '"}}', cid) != expected:
            raise SystemExit("Container belongs to another stack")
    return cid


core, db, gateway = [container(s) for s in ("core", "db", "gateway")]
if docker("port", gateway, "18090/tcp") != "127.0.0.1:28090":
    raise SystemExit("Unexpected Studio mapping")
if docker("inspect", "-f", "{{.HostConfig.RestartPolicy.Name}}", core) != "unless-stopped":
    raise SystemExit("Expected automatic restart policy")

base = "http://127.0.0.1:28090"
token = Path("sessions").read_text().splitlines()[0]


def get(path, expected=200, user=False):
    headers = {"Authorization": "Bearer " + token} if user else {}
    try:
        res = urlopen(Request(base + path, headers=headers), timeout=4)
    except HTTPError as e:
        res = e
    with res:
        if res.status != expected:
            raise ValueError("Unexpected HTTP status")
        return json.load(res)


def restart_count():
    return int(docker("inspect", "-f", "{{.RestartCount}}", core))


def wait(predicate):
    start = time.monotonic()
    while time.monotonic() - start < 60:
        try:
            if predicate():
                return round(time.monotonic() - start, 2)
        except (URLError, OSError, ValueError):
            pass
        time.sleep(.5)
    raise SystemExit("Timed out waiting for service transition")


def ready():
    return (get("/health")["status"] == "ok"
            and get("/studio/readiness")["status"] == "ok"
            and get("/auth/v1/me", user=True)["id"] == identity)


identity = get("/auth/v1/me", user=True)["id"]
wait(ready)
before = restart_count()
start = time.monotonic()
# Exit PID 1 inside the test container so the engine exercises restart policy.
docker("exec", core, "sh", "-c", "kill -TERM 1")
wait(lambda: restart_count() > before and ready())
result = {"core_restart_seconds": round(time.monotonic() - start, 2)}
after = restart_count()
try:
    docker("stop", "--time", "40", db)
    result["db_detection_seconds"] = wait(lambda: get("/health", 503)["status"] == "unavailable"
        and get("/studio/readiness", 503)["database"] == "unavailable")
finally:
    start = time.monotonic()
    docker("start", db)
wait(ready)
if restart_count() != after:
    raise SystemExit("Unexpected Core restart during database recovery")
result["db_recovery_seconds"] = round(time.monotonic() - start, 2)
result["session_preserved"] = True
print(json.dumps(result, indent=2))
