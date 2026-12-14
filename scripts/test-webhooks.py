"""Use only a private PostgreSQL socket and a loopback receiver."""
import runpy
import hashlib
import hmac
import http.server
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
binary = Path(sys.argv[1] if len(sys.argv)>1 else "bin/slb").resolve()
verify_delivery=runpy.run_path(str(root/"skills/superlightbase/scripts/verify_delivery.py"))["verify_delivery"]
secret = secrets.token_hex(32)
received = []

class Receiver(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_POST(self):
        data=self.rfile.read(int(self.headers["Content-Length"]))
        stamp=self.headers["X-SLB-Timestamp"]
        mac=hmac.new(secret.encode(),stamp.encode()+b"."+data,hashlib.sha256)
        assert hmac.compare_digest(self.headers["X-SLB-Signature"],"sha256="+mac.hexdigest())
        obj=verify_delivery(data,stamp,self.headers["X-SLB-Signature"],secret)
        for body,now in [(data+b" ",time.time()),(data,int(stamp)+301)]:
            try:
                verify_delivery(body,stamp,self.headers["X-SLB-Signature"],secret,now=now)
            except ValueError:
                continue
            raise AssertionError("invalid delivery accepted")
        assert self.headers["X-SLB-Delivery"]==obj["id"] and self.path=="/sink"
        received.append(obj)
        status=503 if len(received)==1 else 400 if obj["event"]=="DELETE" else 204
        self.send_response(status)
        self.end_headers()

def call(port,path,token,method="GET",body=None,status=200):
    req=Request("http://127.0.0.1:"+str(port)+path,method=method,
                data=json.dumps(body).encode() if body is not None else None,
                headers={"Content-Type":"application/json","Authorization":"Bearer "+token})
    try:
        res=urlopen(req,timeout=8)
    except HTTPError as err:
        res=err
    with res:
        assert res.status==status,(path,status,res.status)
        data=res.read()
        assert secret.encode() not in data and b"/sink" not in data
        return json.loads(data)

def run(work):
    db="host="+work+" port=5432 user=tester dbname=postgres sslmode=disable"
    env=dict(os.environ,SLB_DATABASE_URL=db,SLB_STORAGE_BACKEND="local")
    for key in ("SLB_API_KEY","SLB_STORAGE_DIR","SLB_WEBHOOK_TARGETS"):
        env.pop(key,None)
    def cmd(*args):
        subprocess.run(args,env=env,cwd=work,check=True,stdout=subprocess.DEVNULL)
    cmd("initdb","-D","pg","-U","tester","-A","trust","--locale=C","-E","UTF8")
    cmd("pg_ctl","-D","pg","-l","pg.log","-o","-k "+work+" -c listen_addresses='' -c unix_socket_permissions=0700","-w","start")
    processes=[]
    try:
        cmd(binary,"init")
        key=json.loads((Path(work)/"slb.json").read_text())["api_key"]
        with http.server.HTTPServer(("127.0.0.1",0),Receiver) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            env["SLB_WEBHOOK_TARGETS"]=json.dumps({"local-test":{"url":"http://127.0.0.1:%d/sink"%server.server_port,"secret":secret}})
            for _ in range(2):
                with socket.socket() as sock:
                    sock.bind(("127.0.0.1",0))
                    port=sock.getsockname()[1]
                processes.append(subprocess.Popen([binary,"start"],env=dict(env,SLB_PORT=str(port)),cwd=work))
                for i in range(150):
                    try:
                        with urlopen(f"http://127.0.0.1:{port}/health",timeout=2):
                            break
                    except OSError:
                        time.sleep(.1)
                else:
                    raise RuntimeError("Core not ready")
            for file in ("scripts/enable-api.sql","examples/pos.sql"):
                cmd("psql","-Xq",db,"-v","ON_ERROR_STOP=1","-f",root/file)
            admin=subprocess.check_output([binary,"admin-token"],env=env,cwd=work,text=True).strip()
            path="/studio/admin/webhooks"
            call(port,path,key,status=401)
            def overview():
                return call(port,path,admin)
            config=dict(source="products",target="local-test",events=["INSERT","UPDATE","DELETE"],fields=["id","stock"])
            assert overview()["targets"]==["local-test"]
            for invalid in [dict(fields=["unknown"]),dict(target="other"),dict(source="users"),dict(events=["DROP"])]:
                call(port,path,admin,"POST",dict(config,**invalid),400)
            target=path+"/"+call(port,path,admin,"POST",config,201)["id"]
            def sql(statement):
                cmd("psql","-Xq",db,"-v","ON_ERROR_STOP=1","-c",statement)
            sql("BEGIN; INSERT INTO slb_api.products(name,stock) VALUES('Rollback',0); ROLLBACK")
            assert not overview()["history"]
            call(port,target+"/pause",admin,"POST")
            sql("INSERT INTO slb_api.products(name,stock) VALUES('Paused',0)")
            assert not overview()["history"]
            call(port,target+"/resume",admin,"POST")
            start=time.monotonic()
            api="/rest/v1/products"
            item=call(port,api,key,"POST",dict(name="Coffee",stock=3),201)
            def wait_for(n):
                for i in range(150):
                    rows=overview()["history"]
                    if len(rows)==n and all(v["status"] in ("delivered","failed") for v in rows):
                        return rows
                    time.sleep(.1)
                raise RuntimeError("delivery timeout")
            rows=wait_for(1)
            assert rows[0]["attempts"]==2 and received[0]==received[1]
            assert received[0]["record"]==dict(id=item["id"],stock=3)
            call(port,api+"?id=eq."+str(item["id"]),key,"PATCH",dict(stock=4))
            sql("DELETE FROM slb_api.products WHERE name='Coffee'")
            rows=wait_for(3)
            assert len(received)==4 and sorted(v["event"] for v in received)==["DELETE","INSERT","INSERT","UPDATE"]
            assert any(v["result"]=="400" and v["status"]=="failed" and v["attempts"]==1 for v in rows)
            assert all("payload" not in row for row in rows)
            start_batch=time.monotonic()
            sql("INSERT INTO slb_api.products(name,stock) SELECT 'Batch-'||i,i FROM generate_series(1,24)i")
            wait_for(27)
            assert len(received)==28 and len(set(v["id"] for v in received))==27
            print(f"24 committed events in {time.monotonic()-start_batch:.3f}s including polling. Total {time.monotonic()-start:.3f}s")
            # Simulate a worker dying after claim. An expired lease is reclaimable.
            call(port,target+"/pause",admin,"POST")
            sql("INSERT INTO slb_auth.deliveries(id,hook,event,payload,status,attempts,due) SELECT k,id,'INSERT',jsonb_build_object('id',k,'event','INSERT'),'sending',1,now()-interval '1 minute' FROM slb_auth.webhooks CROSS JOIN (SELECT gen_random_uuid() k) t")
            call(port,target+"/resume",admin,"POST")
            rows=wait_for(28)
            assert len(received)==29 and rows[0]["attempts"]==2
            call(port,target,admin,"DELETE")
            assert not overview()["hooks"] and not overview()["history"]
            print("Webhook HMAC, field selection, rollback, pause, retry, failure, dual workers and cleanup passed")
            server.shutdown()
    finally:
        for process in processes:
            process.terminate()
        for process in processes:
            process.wait(timeout=12)
        cmd("pg_ctl","-D","pg","-m","fast","-w","stop")

with tempfile.TemporaryDirectory(prefix="slb-hooks-",dir="/tmp") as work:
    run(work)
