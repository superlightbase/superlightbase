"""Disposable STARTTLS sink for test-core.sh. No upstream connection."""
import email
import os
from pathlib import Path
import socketserver
import ssl
import subprocess

work = Path.cwd()
assert work.parent == Path("/tmp").resolve() and work.name.startswith("slb-core.")
assert (work / "pg/postmaster.pid").exists()
Path("test.cnf").write_text("""[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=127.0.0.1
[ext]
subjectAltName=IP:127.0.0.1
basicConstraints=critical,CA:TRUE
""")
subprocess.run(["openssl","req","-new","-x509","-newkey","rsa:2048","-nodes","-days","1",
                "-config","test.cnf","-keyout","test.key","-out","test.crt"],check=True,stderr=subprocess.DEVNULL)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain("test.crt","test.key")

class Sink(socketserver.BaseRequestHandler):
    def handle(self):
        conn = self.request
        conn.settimeout(10)
        conn.sendall(b"220 localhost\r\n")
        reader = conn.makefile("rb")
        while line := reader.readline():
            if line.startswith(b"EHLO"):
                conn.sendall(b"250-localhost\r\n250 STARTTLS\r\n")
            elif line.startswith(b"STARTTLS"):
                conn.sendall(b"220 ready\r\n")
                reader.close()
                conn = tls.wrap_socket(conn,server_side=True)
                reader = conn.makefile("rb")
            elif line.startswith(b"DATA"):
                assert isinstance(conn,ssl.SSLSocket)
                conn.sendall(b"354 go\r\n")
                lines = []
                while chunk := reader.readline():
                    if chunk == b".\r\n":
                        break
                    lines.append(chunk)
                msg = email.message_from_bytes(b"".join(lines))
                assert msg["To"] == "mail@example.test"
                body = msg.get_payload(decode=True).decode()
                kind,code = body.split()
                assert kind in ("verify","reset") and len(code)==32
                Path("code.tmp").write_text(code)
                os.replace("code.tmp",kind+".code")
                conn.sendall(b"250 accepted\r\n")
                return
            else:
                conn.sendall(b"250 ok\r\n")

with socketserver.TCPServer(("127.0.0.1",0),Sink) as server:
    Path("smtp.port").write_text(str(server.server_address[1]))
    server.serve_forever()
