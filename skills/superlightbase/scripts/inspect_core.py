"""Inspect local Core health and API metadata without credentials or row access."""
import argparse
from http.client import HTTPConnection
import json
import sys


def read(port, path):
    conn = HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        conn.request("GET", path, headers={"Accept": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        raw = response.read(2_097_153)
        if len(raw) > 2_097_152:
            raise ValueError("Metadata exceeds 2 MiB")
        return json.loads(raw)
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--table")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Invalid port")
    health = read(args.port, "/health")
    result = {key: health[key] for key in ("status", "version")}
    tables = read(args.port, "/studio/overview")["tables"]
    if args.table:
        row = next((t for t in tables if t["name"] == args.table), None)
        if row is None:
            raise ValueError("Table not in API metadata")
        result["table"] = {key: row[key] for key in ("name", "app", "rls")}
        result["columns"] = [
            {key: c[key] for key in ("name", "type", "primary", "nullable")}
            for c in row["columns"]
        ]
    else:
        result["tables"] = [t["name"] for t in tables]
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"Cannot inspect local Core ({type(exc).__name__}). Check port and schema.")
