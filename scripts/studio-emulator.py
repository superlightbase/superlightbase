"""Start Studio against the Pi's development emulator, or run an isolated S3 test."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shlex
import signal
import subprocess
import tempfile

# Read only the emulator profile over SSH, never the host AWS profile.
REMOTE = """
import configparser, json, pathlib, sys
d = pathlib.Path.home() / ".aws/emulator/9297"
cfg = configparser.RawConfigParser()
cfg.read([str(d/"config"), str(d/"emulator_credentials")])
p = cfg["default"]
print(json.dumps([p["aws_access_key_id"],p["aws_secret_access_key"],
                  p.get("aws_session_token",""),p["region"],(d/"ca.pem").read_text()]),flush=True)
sys.stdin.read()
"""
AWS = """
set -eu
d=$HOME/.aws/emulator/9297
export PATH=$HOME/.local/bin:$HOME/bin:/usr/local/bin:$PATH
export AWS_ENDPOINT_URL=https://127.0.0.1:9297 AWS_SHARED_CREDENTIALS_FILE=$d/emulator_credentials
export AWS_CONFIG_FILE=$d/config AWS_CA_BUNDLE=$d/ca.pem AWS_EC2_METADATA_DISABLED=true
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE AWS_ENDPOINT_URL_S3
aws --endpoint-url https://127.0.0.1:9297 s3api """
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--host", default=os.environ.get("SLB_EMULATOR_HOST"),
                    help="SSH destination, or set SLB_EMULATOR_HOST")
parser.add_argument("--test", action="store_true")
args = parser.parse_args()
if not args.host:
    parser.error("Specify --host user@hostname or set SLB_EMULATOR_HOST")
os.chdir(Path(__file__).resolve().parents[1])
ssh = ["ssh","-T","-oBatchMode=yes","-oConnectTimeout=6","-oStrictHostKeyChecking=yes",
       "-oServerAliveInterval=15","-oServerAliveCountMax=2","-oExitOnForwardFailure=yes"]
bucket = "slb-test-" + secrets.token_hex(8) if args.test else "superlightbase-dev"

def aws(action, check=True):
    return subprocess.run(ssh+["--",args.host,AWS+action+" --bucket "+bucket],
                          stdout=subprocess.DEVNULL,check=check).returncode

def stop(*unused):
    raise KeyboardInterrupt

def main():
    port = 19298 if args.test else 19297
    with tempfile.TemporaryDirectory() as folder:
        tunnel = subprocess.Popen(ssh+["-L",f"127.0.0.1:{port}:127.0.0.1:9297","--",
            args.host,"python3 -c "+shlex.quote(REMOTE)],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        try:
            line = tunnel.stdout.readline()
            if not line:
                raise SystemExit("Koneksi SSH atau konfigurasi emulator gagal.")
            key,secret,token,region,cert = json.loads(line)
            ca = Path(folder)/"ca.pem"
            ca.write_text(cert)
            env = dict(os.environ, SLB_STORAGE_BACKEND="s3", SLB_S3_PROVIDER="emulator", SLB_S3_ENDPOINT=f"https://127.0.0.1:{port}",
                SLB_S3_BUCKET=bucket, SLB_S3_ACCESS_KEY_ID=key, SLB_S3_SECRET_ACCESS_KEY=secret,
                SLB_S3_SESSION_TOKEN=token,SLB_S3_REGION=region,SLB_S3_CA_FILE=str(ca),
                SLB_PORT="8091",SLB_TEST_S3="1" if args.test else "0")
            if args.test:
                aws("create-bucket")
                try:
                    subprocess.run(["sh","scripts/test-core.sh"],env=env,check=True)
                finally:
                    # Only the newly created, randomly named test bucket.
                    cleanup = AWS.replace(" s3api ", " s3 ") + "rm s3://" + bucket + "/superlightbase/ --recursive --only-show-errors"
                    subprocess.run(ssh+["--",args.host,cleanup],check=True)
                    aws("delete-bucket")
                return
            if aws("head-bucket",False):
                aws("create-bucket")
            core = subprocess.Popen(["./bin/slb","start"],env=env)
            try:
                while core.poll() is None:
                    try:
                        core.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        if tunnel.poll() is not None:
                            raise SystemExit("Koneksi emulator terputus.")
                return core.returncode
            finally:
                if core.poll() is None:
                    core.terminate()
                    core.wait()
        finally:
            tunnel.stdin.close()
            if tunnel.poll() is None:
                tunnel.terminate()
            tunnel.wait()

signal.signal(signal.SIGTERM,stop)
try:
    raise SystemExit(main())
except KeyboardInterrupt:
    pass
