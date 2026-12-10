#!/usr/bin/env python3
"""本機預覽用的靜態伺服器。

    python tools/serve.py            # http://localhost:8080
    python tools/serve.py 9000       # 換連接埠

為什麼不用 `python -m http.server`：在 Windows 上它會依登錄檔把 .js 回成 text/plain，
瀏覽器會拒絕載入 ES module（畫面一片空白）。這支固定回正確的 MIME 類型，並關掉快取方便開發。
"""
import functools
import http.server
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
        '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
    }
    quiet = False

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        if not self.quiet:
            super().log_message(*a)


def make_server(port, quiet=False, host='127.0.0.1'):
    h = type('H', (Handler,), {'quiet': quiet})
    return http.server.ThreadingHTTPServer((host, port), functools.partial(h, directory=str(ROOT)))


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    # 綁 0.0.0.0：同一個 Wi-Fi 下的 iPad／手機可以用「http://電腦的區網 IP:連接埠」開來看
    srv = make_server(port, host='0.0.0.0')
    print(f'小琉球 3D 旅遊手冊：http://localhost:{port}   （Ctrl+C 結束）')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
