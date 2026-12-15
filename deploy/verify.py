"""Run on the Docker host. Keep credentials local and out of arguments and output."""
import argparse
import http.client
import json
from pathlib import Path
import ssl
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("host", help="Configured gateway address, for example 127.0.0.1")
parser.add_argument("--studio-port", type=int, default=18090)
parser.add_argument("--https-port", type=int, default=8443)
parser.add_argument("--expected-version")
args = parser.parse_args()
tls = ssl.create_default_context(cafile="deploy/ca.crt")


def get(path, expected, *, studio=False, key=""):
    conn = (http.client.HTTPConnection("127.0.0.1", args.studio_port, timeout=8) if studio else
            http.client.HTTPSConnection(args.host, args.https_port, context=tls, timeout=8))
    try:
        conn.request("GET", path, headers={"Authorization": "Bearer "+key} if key else {})
        response = conn.getresponse()
        if response.status != expected:
            raise SystemExit(f"{path} returned {response.status}, expected {expected}")
        return response.read()
    finally:
        conn.close()


subprocess.run(["docker", "compose", "exec", "-T", "core", "slb", "healthcheck"], check=True)
subprocess.run(["docker", "compose", "exec", "-T", "core", "slb", "healthcheck", "--deep"], check=True)
if json.loads(get("/studio/readiness", 200, studio=True))["status"] != "ok":
    raise SystemExit("Service readiness failed")
health = json.loads(get("/health", 200))
if args.expected_version and health.get("version") != args.expected_version:
    raise SystemExit("Unexpected Core version")
if health.get("status") != "ok" or health != json.loads(get("/health", 200, studio=True)):
    raise SystemExit("Health mismatch")
for path in ["/", "/metrics", "/studio/overview", "/studio/readiness", "/studio/admin/schema", "/agent/v1/products"]:
    get(path, 404)
get("/auth/v1/me", 401)
get("/rest/v1/slb_deploy_probe", 401)
get("/studio/admin/schema", 401, studio=True)
get("/", 200, studio=True)
# A reserved probe name is deliberately absent on a fresh installation.
# Check the key through loopback only, never at a user-supplied destination.
get("/rest/v1/slb_deploy_probe", 404, studio=True,
    key=Path("deploy/secrets/api_key").read_text().strip())
print("TLS, API boundary, Studio, app key and PostgreSQL ready", health["version"])
