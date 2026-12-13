"""Run from the private Pi directory containing slb, load, pb and sb."""

import json
import os
import secrets
import socket
import sqlite3
import statistics
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root = Path.cwd()
pg = Path("/usr/lib/postgresql/17/bin")
ticks = os.sysconf("SC_CLK_TCK")


def run(*args, **kwargs):
    return sp.check_output(args, text=True, **kwargs).strip()


def sql(stmt):
    return run(
        pg / "psql",
        "-XAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        work,
        "-U",
        "tester",
        "-d",
        "postgres",
        "-c",
        stmt,
    )


def request(path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = Request(
        base + path, data, {"Content-Type": "application/json", **(headers or {})}
    )
    try:
        with urlopen(req, timeout=8) as response:
            return json.load(response)
    except HTTPError as e:
        raise RuntimeError((path, e.code, e.read()[:180])) from None


def setup():
    email = "bench@example.test"
    if name == "slb":
        sql(
            "INSERT INTO products(name,stock) SELECT 'Kopi',10 FROM generate_series(1,10000)"
        )
        return "/products", "Bearer " + secret, ""
    if name == "sb":
        key = sql("SELECT id FROM sb.apps WHERE name='bench'")
        headers = {"SB-PUBLIC-KEY": key}
        token = request("/register", {"email": email, "password": secret}, headers)
        headers["Authorization"] = "Bearer " + token
        path = "/db/products_700_"
        request(path, {"name": "Kopi", "stock": 10}, headers)
        sql("""INSERT INTO bench.products(account_id,owner_id,data,created)
            SELECT account_id,owner_id,data,created FROM bench.products CROSS JOIN generate_series(1,9999)""")
        return path, headers["Authorization"], key

    def login(collection):
        return request(
            "/api/collections/" + collection + "/auth-with-password",
            {"identity": email, "password": secret},
        )["token"]

    admin = {"Authorization": login("_superusers")}
    request(
        "/api/collections/users/records",
        {"email": email, "password": secret, "passwordConfirm": secret},
        admin,
    )
    policy = {
        op + "Rule": '@request.auth.id != ""'
        for op in ["view", "list", "update", "create", "delete"]
    }
    request(
        "/api/collections",
        {
            "name": "products",
            "type": "base",
            **policy,
            "fields": [
                {"name": "name", "type": "text"},
                {"name": "stock", "type": "number"},
            ],
        },
        admin,
    )
    with sqlite3.connect(work / "pb_data/data.db") as db:
        db.executemany(
            "INSERT INTO products(id,name,stock) VALUES (?, ?, ?)",
            ((f"{i:015}", "Kopi", 10) for i in range(10000)),
        )
    db.close()
    return "/api/collections/products/records", login("users"), ""


def count():
    if name != "pb":
        table = "bench.products" if name == "sb" else "products"
        return int(sql("SELECT count(*) FROM " + table))
    with sqlite3.connect(work / "pb_data/data.db") as db:
        return db.execute("SELECT count(*) FROM products").fetchone()[0]


def sample():
    pids = [server.pid]
    postmaster = None
    if name != "pb":
        postmaster = int((work / "pg/postmaster.pid").read_text().splitlines()[0])
        children = Path(f"/proc/{postmaster}/task/{postmaster}/children")
        pids += [postmaster] + [int(child) for child in children.read_text().split()]
    cpu = pss = 0
    for pid in pids:
        try:
            proc = Path("/proc") / str(pid)
            fields = (proc / "stat").read_text().rsplit(")", 1)[1].split()
            cpu += int(fields[11]) + int(fields[12])
            # Include workers reaped by PostgreSQL between samples.
            if pid == postmaster:
                cpu += int(fields[13]) + int(fields[14])
            values = (proc / "smaps_rollup").read_text().splitlines()
            pss += int(
                next(line for line in values if line.startswith("Pss:")).split()[1]
            )
            if pid == server.pid:
                rss = int(
                    next(line for line in values if line.startswith("Rss:")).split()[1]
                )
                app_cpu = cpu
        except (FileNotFoundError, ProcessLookupError):
            if pid == server.pid:
                raise
    return rss / 1024, pss / 1024, app_cpu / ticks, cpu / ticks


def bench():
    global server, base
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    base = "http://127.0.0.1:" + port
    env = {
        "HOME": str(work),
        "PATH": "/usr/bin:/bin",
        "PORT": port,
        "BENCH_TOKEN": secret,
        "DATABASE_URL": f"host={work} port=5432 user=tester dbname=postgres sslmode=disable",
        "REDIS_HOST": "mem",
        "KEEP_PERM_COL_NAME": "no",
        "SLB_INIT": "1",
        "APP_SECRET": secret,
        "JWT_SECRET": secret,
        "APP_URL": base,
    }
    args = [root / name]
    health = {"sb": "/ping", "slb": "/health", "pb": "/api/health"}[name]
    if name == "pb":
        run(root / name, "superuser", "upsert", "bench@example.test", secret, env=env)
        args += ["serve", "--http=127.0.0.1:" + port]
    if name == "slb":
        sql("""CREATE TABLE products(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
             name text NOT NULL, stock integer NOT NULL CHECK(stock>=0));
             CREATE ROLE catalog LOGIN;
             GRANT SELECT, INSERT, UPDATE, DELETE ON products TO catalog""")
        env["DATABASE_URL"] = env["DATABASE_URL"].replace("user=tester", "user=catalog")
    with open("server.log", "w") as log:
        start = time.monotonic()
        server = sp.Popen(args, env=env, stdout=log, stderr=log)
        try:
            while True:
                if server.poll() is not None or time.monotonic() - start > 20:
                    raise RuntimeError(Path("server.log").read_text()[-550:])
                try:
                    with urlopen(base + health, timeout=1) as res:
                        if res.status == 200:
                            break
                except OSError:
                    time.sleep(0.01)
            startup = round((time.monotonic() - start) * 1000)
            path, token, key = setup()
            assert count() == 10000
            client_env = {"AUTH": token, "PUBLIC_KEY": key, "BACKEND": name}
            run(root / "load", port + path, "1", "50", env=client_env)
            time.sleep(2)
            idle = [sample() for _ in range(3)]
            rss, pss = [statistics.median(x) for x in list(zip(*idle))[:2]]
            print(
                f"{name} startup_ms={startup} idle_rss={rss:.2f} idle_pss_total={pss:.2f}",
                flush=True,
            )
            for n in [1, 10, 50]:
                for repeat in range(1, 4):
                    before = sample()
                    start = time.monotonic()
                    client = sp.Popen(
                        [root / "load", port + path, str(n), "1000"],
                        stdout=sp.PIPE,
                        text=True,
                        env=client_env,
                    )
                    samples = []
                    while client.poll() is None:
                        samples.append(sample())
                        time.sleep(0.1)
                    result = client.stdout.read().strip()
                    client.stdout.close()
                    if client.returncode:
                        raise RuntimeError("client failed")
                    duration = time.monotonic() - start
                    after = sample()
                    assert count() == 10000
                    memory = [statistics.median(x) for x in list(zip(*samples))[:2]]
                    cpu = [(after[i] - before[i]) * 100 / duration for i in (2, 3)]
                    print(
                        name,
                        n,
                        repeat,
                        result,
                        *(round(x, 2) for x in memory + cpu),
                        sep=",",
                        flush=True,
                    )
                    if (
                        int(Path("/sys/class/thermal/thermal_zone0/temp").read_text())
                        > 78000
                    ):
                        time.sleep(15)
        finally:
            if server.poll() is None:
                server.terminate()
                server.wait(timeout=10)


if not sys.argv[1:] or not set(sys.argv[1:]) <= {"slb", "pb", "sb"}:
    sys.exit("Usage: python3 run.py slb sb pb")
for name in sys.argv[1:]:
    secret = secrets.token_hex(16)
    with tempfile.TemporaryDirectory(dir=root) as directory:
        work = Path(directory)
        os.chdir(work)
        try:
            if name != "pb":
                run(
                    pg / "initdb",
                    "-D",
                    "pg",
                    "-U",
                    "tester",
                    "-A",
                    "trust",
                    "--locale=C",
                    "-E",
                    "UTF8",
                )
                run(
                    pg / "pg_ctl",
                    "-D",
                    "pg",
                    "-l",
                    "pg.log",
                    "-o",
                    f"-k {work} -p 5432 -c listen_addresses='' -c unix_socket_permissions=0700 -c shared_buffers=32MB",
                    "-w",
                    "start",
                )
            bench()
        finally:
            if (work / "pg/postmaster.pid").exists():
                run(pg / "pg_ctl", "-D", "pg", "-m", "fast", "-w", "stop")
            os.chdir(root)
