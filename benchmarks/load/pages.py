"""Compare two equivalent deep pages in the disposable test-core cluster."""
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

work = Path.cwd()
dsn = f"host=/tmp/{work.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (work.parent != Path("/tmp").resolve() or not work.name.startswith("slb-core.")
        or os.environ.get("SLB_DATABASE_URL") != dsn or not (work/"pg/postmaster.pid").exists()):
    raise SystemExit("Requires the isolated Core test cluster")
subprocess.run(["psql", "-Xq", dsn, "-v", "ON_ERROR_STOP=1"], check=True, input="""
CREATE TABLE slb_api.page_sample(id integer PRIMARY KEY, body text NOT NULL);
INSERT INTO slb_api.page_sample SELECT i, md5(i::text) FROM generate_series(1,100000) i;
GRANT SELECT ON slb_api.page_sample TO slb_api_user;
ANALYZE slb_api.page_sample;
""", text=True)
key = json.loads(Path("slb.json").read_text())["api_key"]
url = "http://127.0.0.1:" + sys.argv[1] + "/rest/v1/page_sample?limit=50&"
params = {"offset": "offset=90000", "cursor": urlencode({"page.after": json.dumps({"id":"90000"})})}
times = {name: [] for name in params}
for i in range(22):
    for name in list(params)[::1 if i % 2 else -1]:
        req = Request(url + params[name], headers={"Authorization": "Bearer " + key})
        start = time.perf_counter()
        with urlopen(req, timeout=6) as res:
            rows = json.load(res)
        ms = (time.perf_counter() - start) * 1000
        assert [row["id"] for row in rows] == list(range(90001, 90051))
        if i >= 2:
            times[name].append(ms)
print(json.dumps({k: {"median_ms": statistics.median(v), "samples_ms": v} for k,v in times.items()}, indent=2))
