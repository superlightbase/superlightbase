"""Exercise the live REST endpoints on the private cluster from test-core.sh."""
import json
import sys
from urllib.parse import urlencode
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

base = f"http://127.0.0.1:{sys.argv[1]}/rest/v1/"
key = json.loads(Path("slb.json").read_text())["api_key"]


def call(method, path, body=None, status=200, token=key):
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + token}
    data = None if body is None else json.dumps(body).encode()
    req = Request(base + path, data, headers, method=method)
    try:
        response = urlopen(req, timeout=8)
    except HTTPError as exc:
        response = exc
    with response:
        value = json.load(response)
        assert response.status == status, (path, response.status, value)
        return value


def page(table, key, suffix="", status=200):
    return call("GET", table + "?" + urlencode({"page.after": json.dumps(key)}) + suffix, status=status)


call("GET", "products", status=401, token="wrong")
for table in ["slb_migrations", "sales", "private_table"]:
    call("GET", table, status=404)
call("POST", "rpc/private_func", {}, 404)
assert call("GET", "inventory") == [{"store": 1, "product": 1, "qty": 2}]
assert page("inventory", {"store":"1","product":"0"}) == [{"store":1,"product":1,"qty":2}]
assert page("inventory", {"store":"1","product":"1"}) == []
page("inventory", {"product":"0"}, status=400)
call("POST", "inventory", {"store": 2, "product": 2, "qty": 1}, 403)
call("PATCH", "inventory?product=eq.1", {"qty": 3}, 400)
call("PATCH", "inventory?store=eq.2&product=eq.1", {"qty": 3}, 404)
assert call("PATCH", "inventory?store=eq.1&product=eq.1", {"qty": 3})["qty"] == 3
call("DELETE", "inventory?store=eq.1&product=eq.1", status=403)
call("GET", "products?unknown=eq.1", status=400)
call("GET", "products?limit=101", status=400)
call("POST", "products", {"name": "x", "stock": -1}, 400)
call("POST", "products", {"id": 1, "name": "x"}, 400)
call("POST", "products", {"name": "x" * 65537}, 413)
cat = call("POST", "categories", {"name": "Minuman"}, 201)
coffee = call("POST", "products", {"name": "Kopi", "category_id": cat["id"], "stock": 10}, 201)
tea = call("POST", "products", {"name": "Teh"}, 201)
assert tea["stock"] == 0
call("POST", "products", {"name": "Teh"}, 409)
call("DELETE", "products", status=400)
call("PATCH", "products?stock=gt.0", {"stock": 0}, 400)
call("DELETE", f"categories?id=eq.{cat['id']}", status=409)
assert call("GET", "products?order=stock.desc&limit=1&offset=1") == [tea]
assert call("GET", "products?stock=gte.1&include=categories") == [dict(coffee, categories=cat)]
assert call("GET", "products?category_id=is.null&include=categories")[0]["categories"] is None
cursor = {"id":str(coffee["id"])}
assert page("products",cursor,"&limit=1&stock=eq.0") == [tea]
assert page("products",cursor,"&include=categories") == [dict(tea,categories=None)]
assert page("products",{"id":str(tea["id"])}) == []
for invalid in ({}, {"id":None}, {"wrong":"1"}, {"id":1}, {"id":"x"}, {"id":"1","other":"2"}):
    page("products",invalid,status=400)
for suffix in ("&order=id.desc","&offset=0","&page.after=x"):
    page("products",cursor,suffix,400)
tea_path = f"products?id=eq.{tea['id']}"
assert call("PATCH", tea_path, {"stock": 1})["stock"] == 1
call("DELETE", tea_path)
call("DELETE", tea_path, status=404)
assert call("GET", tea_path) == []


def sell(ref):
    return call("POST", "rpc/sell", {"receipt": ref, "product_id": coffee["id"], "qty": 1})["status"]


with ThreadPoolExecutor(max_workers=10) as pool:
    retries = list(pool.map(sell, ["same"] * 10))
    assert retries.count("sold") == 1 and retries.count("replay") == 9
    sales = list(pool.map(sell, [str(i) for i in range(20)]))
    assert sales.count("sold") == 9 and sales.count("unavailable") == 11
call("POST", "rpc/sell", {"receipt": "same", "product_id": coffee["id"], "qty": 2}, 409)
assert call("GET", "products?name=ilike.ko%25")[0]["stock"] == 0
print("REST CRUD, privileges, filters, relations and concurrent sales passed")
