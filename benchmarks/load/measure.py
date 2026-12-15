"""Sample Docker cgroup v2 CPU and summed per-process RSS on the load host."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

if sys.argv[1:] not in ([], ["--sustained"], ["--soak"]):
    raise SystemExit("Usage: measure.py [--sustained | --soak]")
root = Path.cwd()
if root.parent != Path("/tmp") or not root.name.startswith("slb-load."):
    raise SystemExit("Requires an isolated test stack")
services = {}
for name in ("core", "db", "gateway"):
    cid = subprocess.check_output(["docker", "compose", "ps", "-q", name], text=True).strip()
    pid = subprocess.check_output(["docker", "inspect", "-f", "{{.State.Pid}}", cid], text=True).strip()
    path = Path("/proc", pid, "cgroup").read_text().split("0::")[1].strip()
    services[name] = Path("/sys/fs/cgroup" + path)


def sample(folder):
    cpu = int((folder / "cpu.stat").read_text().split("usage_usec ")[1].split()[0])
    pages = 0
    for pid in (folder / "cgroup.procs").read_text().split():
        try:
            pages += int(Path("/proc", pid, "statm").read_text().split()[1])
        except (FileNotFoundError, ProcessLookupError):
            continue
    return cpu, pages * os.sysconf("SC_PAGE_SIZE") / 1048576


def metrics():
    with urllib.request.urlopen("http://127.0.0.1:28090/metrics", timeout=5) as res:
        return json.load(res)


before = metrics()
initial = {name: sample(folder) for name, folder in services.items()}
peak = {name: initial[name][1] for name in services}
start = time.monotonic()
with tempfile.TemporaryFile(mode="w+") as output:
    with subprocess.Popen(["./load", *sys.argv[1:]], stdout=output) as p:
        while p.poll() is None:
            for name, folder in services.items():
                peak[name] = max(peak[name], sample(folder)[1])
            time.sleep(.2)
        elapsed = time.monotonic() - start
        if p.returncode:
            raise SystemExit(p.returncode)
    output.seek(0)
    stages = [json.loads(line) for line in output]
    if len(stages) != (1 if sys.argv[1:] == ["--sustained"] else 5):
        raise SystemExit("Incomplete benchmark")
result = {"seconds": elapsed, "stages": stages, "containers": {}}
for name, folder in services.items():
    cpu, rss = sample(folder)
    result["containers"][name] = {
        "cpu_one_core_pct": round((cpu-initial[name][0])/10000/elapsed, 2),
        "initial_rss_mib": round(initial[name][1], 2),
        "peak_rss_mib": round(max(peak[name],rss), 2)}
after = metrics()
result["db_max"] = after["db_max"]
for key in ("db_wait_count", "db_wait_ms"):
    if key in after:
        result[key] = after[key] - before[key]
if "transaction_queue" in after:
    for key in ("wait_count", "wait_ms"):
        result["queue_" + key] = after["transaction_queue"][key] - before["transaction_queue"][key]
print(json.dumps(result, indent=2))
