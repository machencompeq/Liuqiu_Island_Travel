#!/usr/bin/env python3
"""煙霧測試：用 Playwright 開頁面，把主要功能點一輪，有 JS 錯誤或檢查不過就 exit 1，並截圖。

    python tools/smoke_test.py            # 預設：擋掉衛星影像／Google／Wikimedia → 測「沒有外部資源」時的內建向量地圖
    python tools/smoke_test.py --live     # 走真實網路（Esri 衛星影像、Commons 遠端照片）
    python tools/smoke_test.py --dist     # 測 dist/ 的單檔版（先跑 tools/build_single.py）

需要：pip install -r tools/requirements.txt && playwright install chromium
選用：npm install → three／gsap 的 CDN 請求會改讀 node_modules（完全離線也能跑）；沒裝就直接連 jsDelivr。
截圖存到 tools/screenshots/。Google 2D／3D 圖層需要真金鑰，這裡不測。
"""
import asyncio
import mimetypes
import os
import pathlib
import re
import sys
import threading

from playwright.async_api import async_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from serve import make_server  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
NM = ROOT / 'node_modules'
SHOTS = ROOT / 'tools/screenshots'
PORT = 8799
LIVE, DIST = '--live' in sys.argv, '--dist' in sys.argv
PAGE = 'dist/xiaoliuqiu-3d-guide.html' if DIST else 'index.html'

CDN = [(r'https://cdn\.jsdelivr\.net/npm/three@[\d.]+/(.*)', NM / 'three'),
       (r'https://cdn\.jsdelivr\.net/npm/gsap@[\d.]+/(.*)', NM / 'gsap'),
       (r'https://cdn\.jsdelivr\.net/npm/3d-tiles-renderer@[\d.]+/(.*)', NM / '3d-tiles-renderer')]
BLOCK = re.compile(r'arcgisonline\.com|googleapis\.com|google\.com|wikimedia\.org|wikipedia\.org|amazonaws\.com')
KM_JS = "parseFloat(document.querySelector('#stats').innerText.match(/([\\d.]+)\\s*km/)[1])"


async def route(r):
    url = r.request.url
    for pat, base in CDN:
        m = re.match(pat, url)
        if m and base.exists():
            p = base / m.group(1).split('?')[0]
            if p.exists():
                ct = 'text/javascript' if p.suffix in ('.js', '.mjs') else (mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
                return await r.fulfill(path=str(p), content_type=ct, headers={'Access-Control-Allow-Origin': '*'})
    if not LIVE and BLOCK.search(url):
        return await r.abort()
    return await r.continue_()


async def run(b, name, vp, mobile, fails, errors):
    pg = await b.new_page(viewport=vp, device_scale_factor=2 if mobile else 1, has_touch=mobile, is_mobile=mobile)
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errors.append(f'[{name}] {e}'))

    def check(ok, what):
        print(f'  {"ok  " if ok else "FAIL"} {what}')
        if not ok:
            fails.append(f'[{name}] {what}')

    async def shot(tag):
        await pg.screenshot(path=str(SHOTS / f'{name}-{tag}.png'))

    print(f'[{name}]')
    await pg.goto(f'http://localhost:{PORT}/{PAGE}', wait_until='commit', timeout=60000)      # 不等 load 事件：CDN 慢的時候會拖很久
    try:
        await pg.wait_for_function('window.__xlq && window.__xlq.ready', timeout=90000)
    except Exception:  # noqa: BLE001
        check(False, '90 秒內啟動完成（window.__xlq.ready）')
        await shot('fail')
        return await pg.close()
    if LIVE:            # 衛星影像是背景載入的，第一次（沒快取）可能要半分鐘
        try:
            await pg.wait_for_function("__xlq.state.base !== 'vector'", timeout=75000)
        except Exception:  # noqa: BLE001
            pass
    await pg.wait_for_timeout(4000)
    base = await pg.evaluate('__xlq.state.base')
    check(base in (('esri', 'google') if LIVE else ('vector',)), f'底圖 = {base}')
    stats = await pg.inner_text('#stats')
    check('km' in stats and 'NaN' not in stats, '總覽統計有里程：' + ' '.join(stats.split()))
    check(await pg.locator('.mk').count() >= 20, '地圖上有景點圖釘')
    await shot('overview')

    # 單日：路線算得出里程、最佳化不會讓里程變長、還原會回到原值
    await pg.evaluate('__xlq.setDay(1)')
    await pg.wait_for_timeout(2600)
    k0 = await pg.evaluate(KM_JS)
    check(k0 > 3, f'1/30 島上騎乘 {k0} km')
    await shot('day')
    await pg.evaluate("document.querySelector('#optShort').click()")
    await pg.wait_for_timeout(900)
    k1 = await pg.evaluate(KM_JS)
    check(k1 <= k0 + .05, f'最短路徑後 {k1} km（原本 {k0} km）')
    await pg.evaluate("document.querySelector('#optReset').click()")
    await pg.wait_for_timeout(600)
    check(abs(await pg.evaluate(KM_JS) - k0) < .05, '還原後里程回到原值')

    # 景點視窗、照片
    await pg.evaluate("__xlq.openModal('vase')")
    await pg.wait_for_timeout(1500)
    check(await pg.locator('#modal.open').count() == 1 and '花瓶岩' in await pg.inner_text('#modal'), '景點視窗打開並顯示花瓶岩')
    n = await pg.evaluate("document.querySelectorAll('#modal img').length")
    check(n >= 1, f'視窗內有 {n} 張圖片（含縮圖）')
    await shot('modal')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(400)
    check(await pg.locator('#modal.open').count() == 0, 'Esc 關閉景點視窗')

    # 視角：放大鍵會讓鏡頭靠近
    d0 = await pg.evaluate('__xlq.cam.dist')
    await pg.evaluate("document.querySelector('#zIn').click()")
    await pg.wait_for_timeout(1000)
    check(await pg.evaluate('__xlq.cam.dist') < d0, '按「＋」鏡頭有拉近')

    if not mobile:      # 滑鼠操作：左鍵拖曳＝平移、滾輪＝縮放、右鍵拖曳＝旋轉／俯仰
        get = lambda: pg.evaluate('__xlq.cam.get()')  # noqa: E731
        c0 = await get()
        await pg.mouse.move(900, 450)
        await pg.mouse.down()
        await pg.mouse.move(1010, 520, steps=8)
        await pg.mouse.up()
        await pg.wait_for_timeout(900)
        c1 = await get()
        check(abs(c1['x'] - c0['x']) + abs(c1['z'] - c0['z']) > 1 and abs(c1['theta'] - c0['theta']) < 1e-6, '左鍵拖曳會平移（不會轉）')
        await pg.mouse.wheel(0, -500)
        await pg.wait_for_timeout(1000)
        c2 = await get()
        check(c2['dist'] < c1['dist'] * .95, f"滾輪往前會拉近（{c1['dist']:.0f} → {c2['dist']:.0f}）")
        await pg.mouse.down(button='right')
        await pg.mouse.move(1100, 470, steps=8)
        await pg.mouse.up(button='right')
        await pg.wait_for_timeout(700)
        c3 = await get()
        check(abs(c3['theta'] - c2['theta']) > .05, '右鍵拖曳會旋轉')

    # 電影導覽：開始後進入 cine 狀態，可以結束
    await pg.evaluate("document.querySelector('#btnCine').click()")
    await pg.wait_for_timeout(5000)
    check(await pg.evaluate('__xlq.state.cine') is True, '電影導覽播放中')
    await shot('cine')
    await pg.evaluate('__xlq.stopCine()')
    await pg.wait_for_timeout(600)
    check(await pg.evaluate('__xlq.state.cine') is False, '電影導覽可以結束')

    await pg.evaluate('__xlq.setDay(-1)')
    await pg.wait_for_timeout(2500)
    await shot('overview-end')
    await pg.close()


async def main():
    SHOTS.mkdir(exist_ok=True)
    threading.Thread(target=make_server(PORT, quiet=True).serve_forever, daemon=True).start()
    fails, errors = [], []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None,
                                    args=['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader'] + (['--use-angle=d3d11'] if sys.platform == 'win32' else []))   # 盡量用真的顯示卡；沒有就退回軟體算圖
        await run(b, 'desktop', {'width': 1400, 'height': 860}, False, fails, errors)
        await run(b, 'mobile', {'width': 390, 'height': 844}, True, fails, errors)
        await b.close()
    print('JS 錯誤：', errors or '無')
    print('未通過：', fails or '無')
    sys.exit(1 if errors or fails else 0)


asyncio.run(main())
