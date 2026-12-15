"""Run trusted release packages on a disposable Linux Docker Compose project."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tarfile
import tempfile
from urllib.request import Request, urlopen

FILES = set("""Dockerfile .dockerignore compose.yaml bin/slb-linux-amd64 bin/slb-linux-arm64
bin/SHA256SUMS deploy/core.json deploy/Caddyfile deploy/init-db.sh deploy/state/.keep
deploy/README.md deploy/up.sh deploy/verify.py deploy/benchmark.py""".split())


def package(path, version, target=None):
    files = FILES if version == "0.9.8" else FILES | {"deploy/preflight.py"}
    with tarfile.open(path, "r:gz") as archive:
        members = archive.getmembers()
        if len(members) != len(files) or {m.name for m in members} != files or not all(m.isfile() for m in members):
            raise ValueError("Unexpected release contents")
        body = {m.name: archive.extractfile(m).read() for m in members}
    if not re.search(r"^\s*image: superlightbase/core:" + re.escape(version) + r"$", body["compose.yaml"].decode(), re.M):
        raise ValueError("Image version mismatch")
    hashes = {}
    for line in body["bin/SHA256SUMS"].decode().splitlines():
        digest, name = line.split()
        hashes[name] = digest
    expected = {"slb-linux-" + a for a in ("amd64", "arm64")}
    if set(hashes) != expected:
        raise ValueError("Unexpected binary manifest")
    for name, digest in hashes.items():
        if hashlib.sha256(body["bin/" + name]).hexdigest() != digest:
            raise ValueError("Binary checksum mismatch")
    if target:
        for name, data in body.items():
            file = target / name
            file.parent.mkdir(exist_ok=True, parents=True)
            file.write_bytes(data)
            file.chmod(0o755 if name.startswith("bin/slb-") or name.endswith(".sh") else 0o644)


PREVIOUS = {"0.9.9": "0.9.8", "1.0.0": "0.9.9"}


def drill(candidate, version, previous):
    prior = PREVIOUS.get(version)
    project = "slbrc" + secrets.token_hex(8)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("SLB_", "COMPOSE_"))}
    env["COMPOSE_PROJECT_NAME"] = project
    with tempfile.TemporaryDirectory(prefix="slb-release-") as work:
        root = Path(work)
        def run(*args, **kw):
            return subprocess.run(args, cwd=root, env=env, check=True, **kw)

        def request(path, key, payload=None):
            headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
            data = None if payload is None else json.dumps(payload).encode()
            req = Request("http://127.0.0.1:38090/" + path, data, headers)
            with urlopen(req, timeout=10) as response:
                return json.load(response)

        def boot(archive, tag):
            package(archive, tag, root)
            (root / "compose.override.yaml").write_text(f"""services:
  gateway:
    ports: !override
      - "127.0.0.1:38443:8443"
      - "127.0.0.1:38090:18090"
  core:
    image: {project}/core:{tag}
""")
            run("sh", "deploy/up.sh", stdout=subprocess.DEVNULL)
            run("python3", "check.py", "127.0.0.1", "--studio-port", "38090",
                "--https-port", "38443", "--expected-version", tag)

        package(candidate, version, root)
        (root / "check.py").write_bytes((root / "deploy/verify.py").read_bytes())
        try:
            if previous:
                boot(previous, prior)
            else:
                boot(candidate, version)
            key = (root / "deploy/secrets/api_key").read_text().strip()
            run("docker", "compose", "exec", "-T", "db", "sh", "-ec",
                'export PGPASSWORD="$(cat /run/secrets/owner_password)"; exec psql -Xq -v ON_ERROR_STOP=1 -U slb_core -d superlightbase',
                input=(Path(__file__).resolve().parents[1] / "examples/notes.sql").read_bytes())
            session = request("auth/v1/signup", key, {"email": "upgrade@example.test",
                              "password": secrets.token_hex(20)})["access_token"]
            note = request("rest/v1/notes", session, {"body":"release test"})
            ca = (root / "deploy/ca.crt").read_bytes()
            def verify_data():
                if request("rest/v1/notes", session) != [note] or ca != (root / "deploy/ca.crt").read_bytes():
                    raise ValueError("Session, RLS row or CA changed")
                if key != (root / "deploy/secrets/api_key").read_text().strip():
                    raise ValueError("App key changed")
            verify_data()
            if previous:
                for archive, tag in ((candidate, version), (previous, prior), (candidate, version)):
                    boot(archive, tag)
                    verify_data()
            folder = root / "deploy/secrets"
            saved = root / "saved"
            folder.rename(saved)
            try:
                try:
                    run("python3", "deploy/preflight.py", capture_output=True)
                except subprocess.CalledProcessError as err:
                    if b"Persistent volume exists" not in err.stderr:
                        raise
                else:
                    raise ValueError("Missing secrets accepted")
            finally:
                saved.rename(folder)
            print(project, "verified persistence and missing-secret guard", flush=True)
        finally:
            if (root / "compose.override.yaml").exists():
                run("docker", "compose", "-p", project, "down", "--volumes")
                for tag in ({version, prior} if previous else {version}):
                    subprocess.run(["docker", "image", "rm", project + "/core:" + tag],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--previous", type=Path, help="Trusted previous deployment package")
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"\d+\.\d+\.\d+", args.version):
        parser.error("Expected a numeric release version")
    package(args.archive, args.version)
    if args.previous:
        if args.version not in PREVIOUS:
            parser.error("No supported rollback pair for this version")
        package(args.previous, PREVIOUS[args.version])
    if not args.check_only:
        drill(args.archive, args.version, None)
        if args.previous:
            drill(args.archive, args.version, args.previous)
