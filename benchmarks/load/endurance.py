"""Run repeated 10k-request batches on a disposable Pi stack for two hours."""
import json
import os
from pathlib import Path
import re
import shutil
import signal
import ssl
import subprocess
import time
from urllib.request import Request, urlopen


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=15).strip()


def verify_stack():
    root = Path.cwd()
    if not re.fullmatch(r"/tmp/slb-load\.[a-zA-Z0-9]{8}", str(root)):
        raise RuntimeError("Run inside the disposable load directory")
    project = "slbload" + root.suffix[1:].lower()
    if (Path("project").read_text().strip() != project or os.environ.get("DOCKER_HOST")
            or os.environ.get("DOCKER_CONTEXT") or docker("context", "show") != "default"):
        raise RuntimeError("Expected local test project")
    ids = {}
    for name in ("gateway", "core", "db"):
        cid = docker("compose", "ps", "-q", name)
        if not re.fullmatch("[0-9a-f]{12,64}", cid):
            raise RuntimeError("Missing running service")
        for key, expected in (("project", project), ("service", name), ("project.working_dir", str(root))):
            fmt = '{{index .Config.Labels "com.docker.compose.' + key + '"}}'
            if docker("inspect", "-f", fmt, cid) != expected:
                raise RuntimeError("Service outside the test project")
        ids[name] = cid
    for target, port in ((8443, 18443), (18090, 28090)):
        if docker("port", ids["gateway"], f"{target}/tcp") != f"127.0.0.1:{port}":
            raise RuntimeError("Unexpected port binding")
    return ids


def rotate(sessions, tls):
    updated = []
    for old in sessions:
        req = Request("https://127.0.0.1:18443/auth/v1/refresh",
                      json.dumps({"refresh_token": old["refresh_token"]}).encode(),
                      {"Content-Type": "application/json"})
        with urlopen(req, context=tls, timeout=10) as response:
            new = json.load(response)
        if new["user"]["id"] != old["user"]["id"] or new["refresh_token"] == old["refresh_token"]:
            raise RuntimeError("Unexpected session rotation")
        updated.append(new)
    with open("sessions.next", "x") as f:
        for session in updated:
            print(session["access_token"], file=f)
    os.replace("sessions.next", "sessions")
    return updated


def guard():
    temp = int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000
    flags = int(subprocess.check_output(["vcgencmd", "get_throttled"], text=True,
                                        timeout=5).split("=")[1], 16)
    if temp >= 80 or flags & 15 or shutil.disk_usage("/tmp").free < 128 * 1024**2:
        raise RuntimeError("Temperature, power or space limit reached")
    return temp


def batch():
    peak = guard()
    start = time.monotonic()
    with subprocess.Popen(["python3", "measure.py", "--sustained"], stdout=subprocess.PIPE,
                          start_new_session=True) as child:
        try:
            while True:
                try:
                    output, _ = child.communicate(timeout=5)
                    break
                except subprocess.TimeoutExpired:
                    peak = max(peak, guard())
                    if time.monotonic() - start > 240:
                        raise RuntimeError("Batch timed out")
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
        if child.returncode:
            raise RuntimeError("Load client failed")
    data = json.loads(output)
    stage, = data["stages"]
    if stage["users"] != 100 or stage["all"]["n"] != 10000 or data["db_max"] != 6:
        raise RuntimeError("Incomplete batch or unexpected pool size")
    data["peak_c"] = peak
    return data


def main():
    os.umask(0o077)
    ids = verify_stack()
    tls = ssl.create_default_context(cafile="deploy/ca.crt")
    sessions = [json.loads(line) for line in Path("rotation").read_text().splitlines()]
    if len(sessions) != 100 or len({s["user"]["id"] for s in sessions}) != 100:
        raise RuntimeError("Expected 100 synthetic users")
    Path("rotation").unlink()
    start = refreshed = time.monotonic()
    rotations = 0
    with open("endurance.jsonl", "x") as log:
        while time.monotonic() - start < 7200:
            if time.monotonic() - refreshed >= 360:
                refreshed = time.monotonic()
                sessions = rotate(sessions, tls)
                rotations += 1
            result = batch()
            for cid in ids.values():
                if docker("inspect", "-f", "{{.RestartCount}} {{.State.Health.Status}}", cid) != "0 healthy":
                    raise RuntimeError("Unhealthy or restarted container")
            result.update(elapsed_s=round(time.monotonic() - start, 2), rotations=rotations)
            print(json.dumps(result), file=log, flush=True)


if __name__ == "__main__":
    main()
