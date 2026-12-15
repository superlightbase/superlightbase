"""Check persistent state before generating any secrets or starting containers."""
import json
from pathlib import Path
import stat
import subprocess


def check(config, existing, folder):
    services = config["services"]
    if services["db"].get("network_mode") != "none" or services["db"].get("ports"):
        raise ValueError("Database must remain private")
    if services["core"].get("ports"):
        raise ValueError("Core must not publish separate ports")
    studio = [p for p in services["gateway"]["ports"] if str(p["target"]) == "18090"]
    if not studio or any(p.get("host_ip") != "127.0.0.1" for p in studio):
        raise ValueError("Studio must be bound to IPv4 loopback")
    if folder.is_symlink():
        raise ValueError("Secret directory cannot be a symlink")
    if not folder.exists():
        if any(config["volumes"][key]["name"] in existing for key in ("database", "storage")):
            raise ValueError("Persistent volume exists. Restore the original deploy/secrets before starting")
        return
    if not folder.is_dir():
        raise ValueError("Invalid secret directory")
    for name in ("postgres_password", "owner_password", "api_key"):
        path = folder / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size == 0:
            raise ValueError("Missing, empty or linked secret file: " + name)
        if path.stat().st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            raise ValueError("Secret file writable by group or others: " + name)


if __name__ == "__main__":
    config = json.loads(subprocess.check_output(["docker", "compose", "config", "--format", "json"]))
    volumes = subprocess.check_output(["docker", "volume", "ls", "-q"], text=True).splitlines()
    try:
        check(config, set(volumes), Path("deploy/secrets"))
    except ValueError as err:
        raise SystemExit(str(err))
