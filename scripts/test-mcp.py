"""Exercise MCP over actual stdio on the disposable test-core cluster."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import select
import subprocess
import sys
from urllib.request import Request, urlopen

port, binary = sys.argv[1:]
work = Path.cwd()
expected = f"host=/tmp/{work.name} port=5432 user=tester dbname=postgres sslmode=disable"
if (not work.name.startswith("slb-core.") or work.parent != Path("/tmp").resolve()
        or os.environ.get("SLB_DATABASE_URL") != expected or not (work / "pg/postmaster.pid").exists()):
    raise SystemExit("Requires the isolated cluster from scripts/test-core.sh")
app = json.loads(Path("slb.json").read_text())["api_key"]
admin = subprocess.check_output([binary, "admin-token"], text=True).strip()
audit = work / "audit.jsonl"


@contextmanager
def session(token="", management="", *rules):
    args = [binary, "mcp", "--port", port, "--audit-file", str(audit)]
    for rule in rules:
        args.extend(["--allow", rule])
    env = dict(os.environ, SLB_MCP_ACCESS_TOKEN=token, SLB_MCP_ADMIN_TOKEN=management)
    with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          env=env, text=True) as proc:
        seq = 0

        def rpc(method, params):
            nonlocal seq
            seq += 1
            msg = dict(jsonrpc="2.0", method=method, params=params)
            if not method.startswith("notifications/"):
                msg["id"] = seq
            print(json.dumps(msg), file=proc.stdin, flush=True)
            if "id" in msg:
                assert select.select([proc.stdout], [], [], 10)[0]
                reply = json.loads(proc.stdout.readline())
                assert reply["id"] == seq
                return reply

        def call(name, ok=True, **arguments):
            reply = rpc("tools/call", dict(name=name, arguments=arguments))
            result = reply.get("result", {})
            if not ok:
                assert "error" in reply or result.get("isError"), name
                return
            assert "error" not in reply and not result.get("isError"), name
            return json.loads(result["content"][0]["text"])

        try:
            rpc("initialize", dict(protocolVersion="2025-06-18", capabilities={},
                                   clientInfo=dict(name="test", version="1")))["result"]
            rpc("notifications/initialized", {})
            tools = rpc("tools/list", {})["result"]["tools"]
            assert {t["name"] for t in tools} == {"get_health", "list_tables", "describe_table",
                                                    "list_buckets", "list_webhooks", "query_records"}
            assert all(t["annotations"]["readOnlyHint"] for t in tools)
            yield call
        finally:
            proc.stdin.close()
            assert proc.wait(timeout=10) == 0


def post(path, token, data):
    req = Request(f"http://127.0.0.1:{port}/" + path, json.dumps(data).encode(),
                  {"Content-Type": "application/json", "Authorization": "Bearer " + token})
    with urlopen(req, timeout=8) as res:
        return json.load(res)


with session() as call:
    assert call("get_health")["status"] == "ok"
    assert "notes" in {t["name"] for t in call("list_tables")["tables"]}
    assert call("describe_table", table="notes")["rls"]
    call("list_buckets", False)
    call("list_webhooks", False)
    call("query_records", False, table="inventory")
    call("unknown_tool", False)
    call("get_health", False, extra="secret-test")
with session(app, admin, "inventory:store") as call:
    assert "buckets" in call("list_buckets")
    assert "hooks" in call("list_webhooks")
    assert call("query_records", table="inventory", equal={"store": "1"}) == {
        "rows": [{"store": 1}]}
    call("query_records", False, table="inventory", equal={"product": "1"})
    call("query_records", False, table="inventory", limit=26)
    call("query_records", False, table="products")
with session("invalid", "", "inventory:qty") as call:
    call("query_records", False, table="inventory")

tokens = []
for i in range(2):
    token = post("auth/v1/signup", app, {"email": f"mcp{i}@example.test",
                                        "password": secrets.token_hex(16)})["access_token"]
    tokens.append(token)
    post("rest/v1/notes", token, {"body": f"private-mcp-{i}"})
with session(tokens[0], "", "notes:body") as call:
    assert call("query_records", table="notes") == {"rows": [{"body": "private-mcp-0"}]}
raw = audit.read_text()
assert audit.stat().st_mode & 0o777 == 0o600
assert not any(value in raw for value in [app, admin, *tokens, "private-mcp", "secret-test", "unknown_tool"])
entries = [json.loads(line) for line in raw.splitlines()]
assert len(entries) == 16 and {"ok", "denied", "invalid"} <= {e["outcome"] for e in entries}
print("MCP stdio, scopes, RLS and audit passed")
