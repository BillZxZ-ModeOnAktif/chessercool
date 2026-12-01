"""Tiny local update feed for the Windows E2E (127.0.0.1 only).
usage: feed_server.py <dir> <port> <mode>   mode: normal | badsha | truncate
  badsha   : latest.yml advertises a wrong sha512 for the installer
  truncate : the installer download is cut off halfway (connection closed)
"""
import base64, http.server, re, socketserver, sys

root, port, mode = sys.argv[1], int(sys.argv[2]), sys.argv[3]

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=root, **k)
    def log_message(self, fmt, *args): sys.stderr.write("feed %s %s\n" % (self.path, args[1] if len(args) > 1 else ""))
    def do_GET(self):
        if mode == "badsha" and self.path.split("?")[0].endswith("latest.yml"):
            text = open(root + "/latest.yml", encoding="utf8").read()
            bad = base64.b64encode(b"\x01" * 64).decode()
            text = re.sub(r"sha512: .*", "sha512: " + bad, text)
            data = text.encode()
            self.send_response(200); self.send_header("Content-Length", str(len(data))); self.send_header("Content-Type", "text/yaml"); self.end_headers(); self.wfile.write(data); return
        if mode == "truncate" and self.path.split("?")[0].endswith(".exe"):
            data = open(root + self.path.split("?")[0], "rb").read()
            self.send_response(200); self.send_header("Content-Length", str(len(data))); self.send_header("Content-Type", "application/octet-stream"); self.end_headers()
            self.wfile.write(data[: len(data) // 2]); self.wfile.flush(); self.connection.close(); return
        super().do_GET()

class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
S(("127.0.0.1", port), H).serve_forever()
