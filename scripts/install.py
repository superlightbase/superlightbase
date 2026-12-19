"""Install a fresh, loopback-only Superlightbase deployment on Linux."""
import argparse
import hashlib
import os
from pathlib import Path
import platform
import re
import shutil
import socket
import subprocess
import sys
import tempfile

VERSION = "1.1.0"
GHCR_IMAGE = "ghcr.io/superlightbase/core@sha256:08ca89da8d02898a737805caf06db70378ded72b85e520a4e3809b412486e9eb"
SHA256 = "58325cea8c11815a85fae7acc2a85a874772d0c65a407ab6ac9a53e0e36adace"
URL = (f"https://github.com/superlightbase/superlightbase/releases/download/"
       f"v{VERSION}/superlightbase-deploy-{VERSION}.tar.gz")


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def check_host(project, ports):
    require(platform.system() == "Linux", "Run on Linux ARM64 or AMD64.")
    for name in ("curl", "docker", "openssl", "sha256sum", "tar", "sh", "python3"):
        require(shutil.which(name), f"Missing prerequisite: {name}")
    endpoint = os.environ.get("DOCKER_HOST") or docker(
        "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    require(endpoint.startswith("unix://"), "Use a local Docker socket.")
    host = docker("info", "--format", "{{.OSType}}/{{.Architecture}}")
    require(host in ("linux/aarch64", "linux/arm64", "linux/x86_64", "linux/amd64"),
            f"Unsupported Docker host: {host}")
    require("--wait-timeout" in docker("compose", "up", "--help"),
            "Docker Compose with up --wait-timeout is required.")
    label = "label=com.docker.compose.project=" + project
    for kind in ("container", "volume", "network"):
        args = ["-a"] if kind == "container" else []
        require(not docker(kind, "ls", *args, "-q", "--filter", label),
                f"Compose project {project} already exists. Use the upgrade guide.")
    volumes = set(docker("volume", "ls", "-q").splitlines())
    for suffix in ("database", "storage", "socket", "certificates", "caddy_config"):
        require(f"{project}_{suffix}" not in volumes, "Existing project volume detected.")
    require(len(set(ports)) == 2, "Choose different API and Studio ports.")
    for port in ports:
        require(1024 <= port <= 65535, "Choose ports from 1024 through 65535.")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", port))


def configure(path, project, https, studio, ghcr=False):
    data = path.read_text()
    for old, new in [
        ("name: superlightbase\n", f"name: {project}\n"),
        ("image: superlightbase/core:", f"image: {project}/core:"),
        ("}:8443:8443", f"}}:{https}:8443"),
        ("127.0.0.1:18090:18090", f"127.0.0.1:{studio}:18090"),
    ]:
        require(data.count(old) == 1, "Unexpected Compose layout.")
        data = data.replace(old, new)
    if ghcr:
        local = f"image: {project}/core:{VERSION}\n    build:\n      context: .\n"
        require(data.count(local) == 1, "Unexpected Core build configuration.")
        data = data.replace(local, f"image: {GHCR_IMAGE}\n")
    path.write_text(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", default="superlightbase")
    parser.add_argument("--dir", type=Path)
    parser.add_argument("--https-port", type=int, default=8443)
    parser.add_argument("--studio-port", type=int, default=18090)
    parser.add_argument("--ghcr", action="store_true", help="Pull the pinned Core image instead of building locally")
    parser.add_argument("--check", action="store_true", help="Only check host and destination")
    args = parser.parse_args()
    require(re.fullmatch("[a-z][a-z0-9-]{0,47}", args.project), "Invalid project name.")
    target = (args.dir or Path.home() / args.project).expanduser().absolute()
    require(not os.path.lexists(target), f"Refusing existing path: {target}")
    require(target.parent.is_dir(), "Create the parent directory first.")
    os.umask(0o077)
    for key in list(os.environ):
        if key.startswith(("COMPOSE_", "SLB_")) or key == "DOCKER_DEFAULT_PLATFORM":
            del os.environ[key]
    require(not (os.environ.get("DOCKER_CONTEXT") and os.environ.get("DOCKER_HOST")),
            "Choose one local Docker endpoint.")
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".slb-") as tmp:
        os.chdir(tmp)
        check_host(args.project, (args.https_port, args.studio_port))
        print(f"Host ready for Superlightbase {VERSION} in {target}", flush=True)
        if args.check:
            return
        archive = Path(tmp) / "release.tar.gz"
        subprocess.run(["curl", "-q", "-fsSL", "--proto", "=https", "--proto-redir",
                        "=https", "--retry", "2", "--max-time", "300", "-o", str(archive), URL],
                       check=True)
        require(hashlib.sha256(archive.read_bytes()).hexdigest() == SHA256,
                "Deployment archive checksum mismatch.")
        target.mkdir(mode=0o700)
        subprocess.run(["tar", "-xzf", str(archive), "-C", str(target)], check=True)
        os.chdir(target)
        configure(Path("compose.yaml"), args.project, args.https_port, args.studio_port, args.ghcr)
    print(f"Starting {args.project}. Keep {target} and deploy/secrets private.", flush=True)
    subprocess.run(["sh", "deploy/up.sh"], check=True)
    subprocess.run(["python3", "deploy/verify.py", "127.0.0.1", "--expected-version", VERSION,
                    "--studio-port", str(args.studio_port), "--https-port", str(args.https_port)],
                   check=True)
    print(f"Studio  http://127.0.0.1:{args.studio_port}/")
    print(f"API     https://127.0.0.1:{args.https_port}/")
    print(f"From {target} create the first Studio Owner using your email address.")
    print("docker compose exec core slb studio-admin admin@example.com")


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Installation stopped. {error}")
