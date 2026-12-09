#!/usr/bin/env python3
"""離線煙霧測試：用 Playwright 開頁面，CDN 與圖磚請求全部導到本機檔案，檢查有沒有 JS 錯誤並截圖。

需要：npm install（取得 three / gsap / 3d-tiles-renderer 本機副本）、python3 tools/make_fake_tiles.py、
      pip install -r tools/requirements.txt && playwright install chromium
用法：python3 tools/smoke_test.py            → 截圖存到 tools/screenshots/
"""
import asyncio, mimetypes, pathlib, re, sys, threading, http.server, functools
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
NM = ROOT / 'node_modules'
TILES = ROOT / 'tools/fake-tiles'
SHOTS = ROOT / 'tools/screenshots'; SHOTS.mkdir(exist_ok=True)
PORT = 8799

MAP = [  # (URL 正規式, 本機路徑樣板)
    (r'https://cdn\.jsdelivr\.net/npm/three@[\d.]+/(.*)', NM / 'three' / r'\1'),
    (r'https://cdn\.jsdelivr\.net/npm/gsap@[\d.]+/(.*)', NM / 'gsap' / r'\1'),
    (r'https://cdn\.jsdelivr\.net/npm/3d-tiles-renderer@[\d.]+/(.*)', NM / '3d-tiles-renderer' / r'\1'),
    (r'https://server\.arcgisonline\.com/.*/tile/(\d+)/(\d+)/(\d+)', TILES / 'sat' / r'\1' / r'\2' / r'\3.jpg'),
    (r'https://s3\.amazonaws\.com/elevation-tiles-prod/terrarium/(\d+)/(\d+)/(\d+)\.png', TILES / 'dem' / r'\1' / r'\2' / r'\3.png'),
]

async def route(r):
    url = r.request.url
    for pat, tpl in MAP:
        m = re.match(pat, url)
        if m:
            p = pathlib.Path(m.expand(str(tpl)).split('?')[0])
            if p.exists():
                ct = mimetypes.guess_type(str(p))[0] or ('text/javascript' if p.suffix in ('.js', '.mjs') else 'application/octet-stream')
                return await r.fulfill(path=str(p), content_type=ct, headers={'Access-Control-Allow-Origin': '*'})
            return await r.fulfill(status=404, body='missing ' + str(p))
    if url.startswith(f'http://localhost:{PORT}'):
        return await r.continue_()
    return await r.abort()  # 其他外部連線（Wikimedia、Google）一律擋掉

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    h = functools.partial(Quiet, directory=str(ROOT))
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), h).serve_forever()

async def main():
    threading.Thread(target=serve, daemon=True).start()
    errors = []
    async with async_playwright() as p:
        import os
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        for name, vp in [('desktop', {'width': 1400, 'height': 860}), ('mobile', {'width': 390, 'height': 844})]:
            pg = await b.new_page(viewport=vp)
            await pg.route('**/*', route)
            pg.on('pageerror', lambda e, n=name: errors.append(f'[{n}] {e}'))
            await pg.goto(f'http://localhost:{PORT}/index.html'); await pg.wait_for_timeout(9000)
            layer = await pg.evaluate('window.__xlq.state.layer')
            print(f'[{name}] layer={layer} stats={await pg.inner_text("#stats")!r}')
            await pg.screenshot(path=str(SHOTS / f'{name}-overview.png'))
            if name == 'desktop':
                await pg.click('.ri[data-i="1"]'); await pg.wait_for_timeout(2300)
                await pg.screenshot(path=str(SHOTS / 'desktop-day2.png'))
                await pg.click('#optShort'); await pg.wait_for_timeout(800)
                print('[desktop] after 最短路徑:', await pg.inner_text('#stats'))
                await pg.click('#optReset'); await pg.click('#stopList .stop:nth-child(5) .info'); await pg.wait_for_timeout(1500)
                await pg.screenshot(path=str(SHOTS / 'desktop-modal.png'))
                await pg.evaluate("window.__xlq.applyLayer('art')"); await pg.wait_for_timeout(1500)
                await pg.screenshot(path=str(SHOTS / 'desktop-art.png'))
        await b.close()
    print('JS errors:', errors or 'none')
    sys.exit(1 if errors else 0)

asyncio.run(main())
