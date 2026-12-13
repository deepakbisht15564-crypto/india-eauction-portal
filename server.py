from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent


class AuctionHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def json_response(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/auctions":
            try:
                with (ROOT / "auctions.json").open("r", encoding="utf-8") as file:
                    return self.json_response(200, json.load(file))
            except (FileNotFoundError, json.JSONDecodeError) as error:
                return self.json_response(500, {"error": str(error), "auctions": []})
        return super().do_GET()

    def do_POST(self):
        if self.path == "/api/refresh":
            try:
                subprocess.run(
                    [sys.executable, str(ROOT / "collector.py")],
                    cwd=str(ROOT),
                    check=True,
                    timeout=900,
                )
                with (ROOT / "auctions.json").open("r", encoding="utf-8") as file:
                    return self.json_response(200, json.load(file))
            except (subprocess.TimeoutExpired, subprocess.CalledProcessError, FileNotFoundError, json.JSONDecodeError) as error:
                return self.json_response(502, {"error": str(error)})
        self.json_response(404, {"error": "Not found"})


if __name__ == "__main__":
    port = 4173
    print(f"BidEstate local preview running at http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), AuctionHandler).serve_forever()
