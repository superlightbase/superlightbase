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
def session(token="", management="", *rules, agent="", file=False):
    args = [binary, "mcp", "--port", port, "--audit-file", str(audit)]
    if file:
        secret = work / "agent.token"
        secret.touch(mode=0o600)
        secret.write_text(agent + "\n")
        args.extend(["--agent-token-file", str(secret)])
        agent = ""
    for rule in rules:
        args.extend(["--allow", rule])
    env = dict(os.environ, SLB_MCP_AGENT_TOKEN=agent, SLB_MCP_ACCESS_TOKEN=token, SLB_MCP_ADMIN_TOKEN=management)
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

# Managed credentials never inherit the app key or admin token.
from urllib.error import HTTPError
from concurrent.futures import ThreadPoolExecutor


def request(path, key, status=200, method="GET", body=None):
    req = Request(f"http://127.0.0.1:{port}/" + path,
                  json.dumps(body).encode() if body else None,
                  {"Content-Type": "application/json", "Authorization": "Bearer " + key}, method=method)
    try:
        response = urlopen(req, timeout=8)
    except HTTPError as exc:
        response = exc
    with response:
        if status is None:
            return response.status
        assert response.status == status, (path, response.status, status)
        return json.load(response)


base = "studio/admin/agents"
records = "agent/v1/inventory"
rule = dict(name="Reader", source="inventory", fields=["store"], rpm=8)
request(base, app, 401)
for bad in [dict(fields=["missing"]), dict(source="notes", fields=["body"]), dict(rpm=0)]:
    request(base, admin, 400, "POST", {**rule, **bad})
created = request(base, admin, 200, "POST", rule)
managed = created["token"]
request("rest/v1/inventory", managed, 401)
request(base, managed, 401)
assert request(records, managed) == [{"store": 1}]
for path in [records+"?include=products", records+"?qty=eq.2", "agent/v1/products"]:
    request(path, managed, 403)
with session(app, admin, "products:name", agent=managed, file=True) as call:
    assert call("query_records", table="inventory", equal={"store": "1"}) == {"rows": [{"store": 1}]}
    call("list_webhooks", False)
    call("query_records", False, table="products")
with ThreadPoolExecutor(5) as pool:
    results = list(pool.map(lambda _: request(records, managed, None), range(5)))
assert sorted(results) == [200, 200, 429, 429, 429], results
request(base+"/"+created["id"], admin, 200, "DELETE")
request(records, managed, 401)
summary = request(base, admin)
assert managed not in json.dumps(summary) and "digest" not in json.dumps(summary)
assert {e["status"] for e in summary["history"]} >= {200, 401, 403, 429}
assert managed not in audit.read_text()
print("Managed token, projection, shared quota, revocation and audit passed")

scopes = [dict(source="inventory", fields=["store"]), dict(source="categories", fields=["name"])]
payload = dict(name="Analyst", scopes=scopes, rpm=2, days=7)
before = len(request(base, admin)["agents"])
for bad in (dict(scopes=[]), dict(days=0), dict(days=366), dict(scopes=scopes*2),
            dict(scopes=scopes+[dict(source="notes", fields=["body"])])):
    request(base, admin, 400, "POST", {**payload, **bad})
assert len(request(base, admin)["agents"]) == before
issued = request(base, admin, 200, "POST", payload)
path = base + "/" + issued["id"]
key = issued["token"]
assert request(records, key) == [{"store": 1}]
request("agent/v1/categories", key)
request(records, key, 429)
request(path+"/quota", admin, 400, "POST", {"rpm": 601})
request(path+"/quota", admin, 200, "POST", {"rpm": 6})
request("agent/v1/categories?id=eq.1", key, 403)
request("agent/v1/products", key, 403)
request(base+"/retention", admin, 400, "POST", {"days": -1})
request(base+"/retention", admin, 200, "POST", {"days": 14})
snapshot = request(base, admin)
assert snapshot["retention"] == 14
assert sum(row["total"] for row in snapshot["usage"] if row["agent"] == issued["id"]) == 5
assert sum(row["ok"] for row in snapshot["usage"] if row["agent"] == issued["id"]) == 2
request(base+"/retention", admin, 200, "POST", {"days": 0})
subprocess.run(["psql", "-Xq", expected, "-v", "ON_ERROR_STOP=1", "-c",
                "UPDATE slb_auth.agents SET expires_at=now()-interval '1 hour' WHERE id='"+issued["id"]+"'"], check=True)
request(records, key, 401)
rotation = dict(generation=1, days=1)
new = request(path+"/rotate", admin, 200, "POST", rotation)["token"]
request(path+"/rotate", admin, 409, "POST", rotation)
request(records, key, 401)
assert request(records, new) == [{"store": 1}]
request("agent/v1/categories", new)
request(records, new, 429)
request(path, admin, 200, "DELETE")
request(path+"/rotate", admin, 409, "POST", dict(generation=2, days=5))
assert new not in json.dumps(request(base, admin))
print("Multiple scopes, expiry, rotation, quotas, usage and retention settings passed")

# Maximum scope payload exceeds the ordinary auth form size.
wide = ["field_" + "x" * 54 + str(i) for i in range(40)]
tables = ["agent_wide_" + str(i) for i in range(8)]
ddl = []
for table in tables:
    ddl.append(f"CREATE TABLE slb_api.{table}(id integer PRIMARY KEY, " +
               ", ".join(f"{col} integer" for col in wide) + ")")
    ddl.append(f"GRANT SELECT ON slb_api.{table} TO slb_api_user")
def execute_sql(statements):
    subprocess.run(["psql", "-Xq", expected, "-v", "ON_ERROR_STOP=1"],
                   input=";\n".join(statements)+";\n", text=True, check=True)

execute_sql(ddl)
maximum = dict(name="Wide", rpm=60, scopes=[dict(source=name, fields=wide) for name in tables])
wide_agent = request(base, admin, 200, "POST", maximum)
assert request("agent/v1/"+tables[-1], wide_agent["token"]) == []
request(base+"/"+wide_agent["id"], admin, 200, "DELETE")
execute_sql(["DROP TABLE slb_api."+name for name in tables])
print("Maximum 8 x 40 managed grants passed")
