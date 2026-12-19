"""Integration test for the embedded setup wizard, with an isolated PostgreSQL cluster."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess as sp
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler

binary = Path(sys.argv[1] if len(sys.argv) > 1 else "bin/slb").resolve()
env = {k: v for k, v in os.environ.items() if not k.startswith(("SLB_", "PG"))}
opener = build_opener(ProxyHandler({}))


def run(*args, **kw):
    return sp.run(args, cwd=work, env=env, check=True, stdout=sp.DEVNULL, **kw)


def send(path, body=None, status=200, **headers):
    data = json.dumps(body).encode() if body is not None else None
    req = Request(base + path, data=data, headers={"Origin": base, "Content-Type": "application/json", **headers})
    try:
        res = opener.open(req, timeout=45)
    except HTTPError as e:
        res = e
    assert res.status == status, (path, status, res.status)
    return res


def ready():
    for _ in range(120):
        try:
            with opener.open(base + "/health", timeout=1) as res:
                if json.load(res)["status"] == "ok":
                    return
        except OSError:
            pass
        time.sleep(.1)
    raise RuntimeError("Core not ready")


with tempfile.TemporaryDirectory(prefix="slb-setup-", dir="/tmp") as directory:
    work = Path(directory)
    password = secrets.token_urlsafe(20) + ":@/%?"
    (work / "pw").write_text(password + "\n")
    run("initdb", "-D", "pg", "-U", "tester", "--locale=C", "-E", "UTF8", "--auth-local=trust",
        "--auth-host=scram-sha-256", "--pwfile=pw")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    run("pg_ctl", "-D", "pg", "-l", "pg.log", "-o",
        f"-p {port} -k {work} -c listen_addresses=127.0.0.1", "-w", "start")
    proc = None
    try:
        proc = sp.Popen([binary, "setup", "--port", "0"], cwd=work, env=env,
                        stdout=sp.PIPE, stderr=sp.DEVNULL, text=True)
        proc.stdout.readline()
        link = proc.stdout.readline().strip()
        base, token = link.split("/setup#")
        auth = {"X-SLB-Setup": token}
        owner = dict(email="owner@example.test", ownerPassword=secrets.token_urlsafe(24))
        project = dict(project="Toko Nusantara", database="toko_nusantara", user="tester",
                       port=port, password=password, connections=6)
        path = work / "slb.json"
        send("/setup")
        send("/setup/check", project, 403)
        send("/setup/check", project, 403, **{**auth, "Origin": "http://other.invalid"})
        send("/setup/check", dict(project, database="postgres"), 409, **auth)
        send("/setup/check", dict(project, password="invalid"), 422, **auth)
        assert "version" in json.load(send("/setup/check", project, **auth))
        send("/setup/finish", dict(project, **dict(owner, ownerPassword="bad")), 400, **auth)
        assert not path.exists()
        send("/setup/finish", {**project, **owner}, 201, **auth)
        ready()
        assert path.stat().st_mode & 0o077 == 0
        original = path.read_bytes()
        assert owner["ownerPassword"].encode() not in original
        send("/setup/finish", project, 404, **auth)
        proc.terminate()
        proc.wait(timeout=12)
        assert sp.run([binary, "setup"], cwd=work, env=env, timeout=5,
                      stdout=sp.DEVNULL, stderr=sp.DEVNULL).returncode != 0
        assert path.read_bytes() == original
        proc = sp.Popen([binary, "start"], cwd=work, env=env, stderr=sp.DEVNULL)
        ready()
        h = {"X-SLB-Studio": "1"}
        res = send("/studio/session", dict(email=owner["email"], password=owner["ownerPassword"]), **h)
        h["Cookie"] = res.headers["Set-Cookie"].split(";")[0]
        assert json.load(send("/studio/admin/account", **h))["role"] == "owner"
        overview = json.load(send("/studio/overview", **h))
        assert overview["project"] == project["project"] and overview["name"] == project["database"]
        print("Setup authorization, conflicts, configuration, restart and Owner login passed")
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=12)
        run("pg_ctl", "-D", "pg", "-m", "fast", "-w", "stop")
