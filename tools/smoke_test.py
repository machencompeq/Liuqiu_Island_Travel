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
    check('又稱' in await pg.inner_text('#modal .aka') and '花瓶石' in await pg.inner_text('#modal .aka'), '景點卡片有別名（又稱：花瓶石）')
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

    # 旋轉：⟳ 按一下轉 45°、點指北針轉回正北
    t0 = await pg.evaluate('__xlq.cam.theta')
    await pg.locator('#rotR').click()
    await pg.wait_for_timeout(900)
    t1 = await pg.evaluate('__xlq.cam.theta')
    check(abs(abs(t1 - t0) - 0.785) < .1, f'按 ⟳ 旋轉 45°（{t1 - t0:+.2f} rad）')
    await pg.locator('#compass').click()
    try:                # 等到真的轉回去（機器忙的時候動畫會慢一點，固定等 1.3 秒不夠）
        await pg.wait_for_function('Math.abs(((__xlq.cam.theta + Math.PI) % (2 * Math.PI)) - Math.PI) < .03', timeout=6000)
    except Exception:  # noqa: BLE001
        pass
    await pg.wait_for_timeout(300)
    t2 = await pg.evaluate('__xlq.cam.theta')
    check(abs(((t2 + 3.14159) % 6.28318) - 3.14159) < .03, '點指北針轉回北方朝上')

    # 版面：右下角的控制鈕都在畫面內、彼此不重疊
    boxes = await pg.evaluate("""['#rotL', '#compass', '#rotR', '#zIn', '#zOut', '#btnTilt', '#peg'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [q, r.left, r.top, r.right, r.bottom] })""")
    vw, vh = vp['width'], vp['height']
    inside = all(b[1] >= 0 and b[2] >= 0 and b[3] <= vw + .5 and b[4] <= vh + .5 for b in boxes)
    overlap = any(a[1] < b[3] - 1 and a[3] > b[1] + 1 and a[2] < b[4] - 1 and a[4] > b[2] + 1 for i, a in enumerate(boxes) for b in boxes[i + 1:])
    check(inside and not overlap, '控制鈕都在畫面內且不重疊')

    # 沿路線跑的機車（單日才有）
    r0 = await pg.evaluate('(() => { const o = __xlq.riderObj.bike, r = __xlq.rider; return r ? [r.pts.length, o.position.x, o.position.z] : null })()')
    await pg.wait_for_timeout(1600)
    r1 = await pg.evaluate('(() => { const o = __xlq.riderObj.bike, r = __xlq.rider; return r ? [r.pts.length, o.position.x, o.position.z] : null })()')
    check(bool(r0 and r1) and r0[0] > 20 and abs(r0[1] - r1[1]) + abs(r0[2] - r1[2]) > .05, '機車沿著當天路線移動')

    # 街景：放在白沙港附近的路上 → 第一人稱、可前進、有 Google 街景連結、可離開
    await pg.evaluate('(() => { const p = __xlq.toLocal(22.3530, 120.3810); __xlq.enterStreet(p.x, p.z, .6); })()')
    await pg.wait_for_timeout(2600)
    check(await pg.evaluate("__xlq.street.on && document.body.classList.contains('street')") is True, '進入街景')
    await shot('street')
    bar = await pg.evaluate("(() => { const r = document.querySelector('#streetBar').getBoundingClientRect(); return [r.left, r.right, r.bottom] })()")
    check(bar[0] >= -1 and bar[1] <= vw + 1 and bar[2] <= vh + 1, '街景列完整顯示在畫面內')
    s0 = await pg.evaluate('[__xlq.street.x, __xlq.street.z]')
    moved = 0
    for _ in range(4):          # 這個方向沒路就轉 45° 再試
        await pg.locator('#stF').click()
        await pg.wait_for_timeout(2400)
        s1 = await pg.evaluate('[__xlq.street.x, __xlq.street.z]')
        moved = ((s0[0] - s1[0]) ** 2 + (s0[1] - s1[1]) ** 2) ** .5 * 10
        if moved > 5:
            break
        await pg.locator('#stR').click()
        await pg.wait_for_timeout(600)
    check(moved > 5, f'街景按「前進」沿著路走（{moved:.0f} m）')
    href = await pg.get_attribute('#stG', 'href') or ''
    check(href.startswith('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=22.3'), 'Google 街景連結指向目前位置')
    await pg.locator('#stX').click()
    await pg.wait_for_timeout(1800)
    check(await pg.evaluate('!__xlq.street.on && __xlq.cam.enabled') is True, '離開街景回到地圖')

    # 別名／所屬景點：候選的「紅番石・觀音石」其實在已排的厚石裙礁範圍內，卡片要講清楚
    await pg.evaluate("__xlq.openModal('redrock')")
    await pg.wait_for_timeout(700)
    txt = await pg.inner_text('#modal')
    check('厚石裙礁' in txt and '會到' in txt and '還沒排進行程' not in txt, '紅番石・觀音石的卡片標示在厚石裙礁範圍內、哪天會到')
    await pg.evaluate("__xlq.openModal('houshi')")
    await pg.wait_for_timeout(700)
    aka = await pg.inner_text('#modal .aka')
    check('厚石群礁' in aka and '紅番石' in aka and '老鼠石' in aka, '厚石裙礁的卡片列出別名與範圍內的小景點')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(500)

    # 海龜：每個出沒點一群海龜＋機率標籤；「海龜」按鈕打開指南（出沒點、業者、報名、規定、來源）
    nt = await pg.evaluate('__xlq.TURTLE_SPOTS.length')
    groups = await pg.evaluate("__xlq.animated.filter(a => a.type === 'turtle').length")
    check(nt >= 6 and await pg.locator('.tk').count() == nt and groups >= nt * 2, f'{nt} 個海龜出沒點都有機率標籤與海龜群（共 {groups} 隻）')
    await pg.evaluate("__xlq.openModal('vase')")
    await pg.wait_for_timeout(600)
    check('海龜遇見機率：很高' in await pg.inner_text('#modal'), '花瓶岩卡片顯示海龜遇見機率')
    await pg.evaluate("document.querySelector('#mTurtle').click()")
    await pg.wait_for_timeout(1500)          # 等視窗的滑入動畫結束再量位置
    g = await pg.inner_text('#modal')
    check(all(k in g for k in ['海龜出沒點與遇見機率', '浮潛業者', '報名時間', '看海龜的規定', '資料來源', '12/1–3/31']), '海龜與浮潛指南有出沒點、業者、報名時間、規定、來源與封閉期提醒')
    check(await pg.locator('#modal .shop').count() >= 4 and await pg.locator('#modal .srcs a').count() >= 10 and await pg.locator('#modal .tlist li.on').count() == 1, '指南列出業者與來源連結，並標出剛才點的出沒點')
    gb = await pg.evaluate("(() => { const r = document.querySelector('#card').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()")
    check(gb[0] >= -1 and gb[1] >= -1 and gb[2] <= vw + 1 and gb[3] <= vh + 1, '指南視窗完整在畫面內')
    await shot('turtle-guide')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(500)
    await pg.evaluate("document.querySelector('#btnTurtle').click()")
    await pg.wait_for_timeout(500)
    check(await pg.locator('#modal.open .guide, #modal.open #card.guide').count() >= 1, '上方「海龜」按鈕可以打開指南')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(500)

    # 丟小人 → 直接開 Google 街景（官方 Maps URL；測試把 window.open 換成記錄用的假函式，不真的開分頁）
    await pg.evaluate("(() => { localStorage.removeItem('xlq3d-street-sim'); window.__opened = []; window.open = u => { __opened.push(u); return {}; }; })()")
    await pg.evaluate("__xlq.flyTo(__xlq.toLocal(22.3530, 120.3805), 60, { phi: .5, theta: 0, dur: .2 })")
    await pg.wait_for_timeout(900)
    pb = await pg.locator('#peg').bounding_box()
    tx, ty = vw * (.62 if vw > 900 else .55), vh * (.5 if vh > 500 else .45)
    if mobile:          # 觸控裝置：點一下小人，再點地圖
        await pg.locator('#peg').tap()
        await pg.wait_for_timeout(300)
        await pg.touchscreen.tap(tx, ty)
    else:               # 滑鼠：把小人拖到地圖上放開
        await pg.mouse.move(pb['x'] + pb['width'] / 2, pb['y'] + pb['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(tx + 60, ty + 40, steps=6)
        await pg.mouse.move(tx, ty, steps=6)
        await pg.mouse.up()
    await pg.wait_for_timeout(700)
    opened = await pg.evaluate('window.__opened')
    check(len(opened) == 1 and opened[0].startswith('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=22.3'), '丟小人直接開 Google 街景（官方連結）')
    check(await pg.evaluate("__xlq.gsv.on && !__xlq.street.on && document.querySelector('#gsv').classList.contains('open')") is True, '開啟後留一張卡片（可再開一次／改 3D 模擬）')
    await shot('gsv-card')
    await pg.locator('#gsvX').click()
    await pg.wait_for_timeout(300)
    check(await pg.evaluate('__xlq.gsv.on') is False, 'Google 街景卡片可以關閉')
    # 有金鑰 → 嵌在頁面裡（Maps Embed API）。用假金鑰，並擋掉對 Google 的請求
    await pg.route('**/maps/embed/**', lambda r: r.abort())
    await pg.evaluate("(() => { const p = __xlq.toLocal(22.3530, 120.3810); __xlq.openGoogleStreet(p.x, p.z, { key: 'TEST_KEY', embed: true }); })()")
    await pg.wait_for_timeout(500)
    src = await pg.get_attribute('#gsvFrame', 'src') or ''
    check(src.startswith('https://www.google.com/maps/embed/v1/streetview?key=TEST_KEY&location=22.3') and await pg.evaluate("document.body.classList.contains('gsv')"), '有金鑰時街景嵌在頁面裡（Maps Embed API）')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(300)
    check(await pg.evaluate("!__xlq.gsv.on && !document.body.classList.contains('gsv')") is True, 'Esc 關閉嵌入的街景')
    await pg.unroute('**/maps/embed/**')

    # ── v0.7 時間與光線：太陽位置算得對；調到晚上會進入夜景；時間面板完整在畫面內
    sol = await pg.evaluate("(() => { const s = __xlq.solar(new Date(2027, 0, 29), 12); return [s.rise, s.set]; })()")
    check(abs(sol[0] - 6.633) < .06 and abs(sol[1] - 17.733) < .06, f'1/29 日出／日落 = {sol[0]:.2f}／{sol[1]:.2f} 時（中央氣象署屏東縣：06:38／17:44）')
    await pg.evaluate('__xlq.setTime(20, 0)')
    await pg.wait_for_timeout(700)
    check(await pg.evaluate('__xlq.tod.el') < -10 and '20:00' in await pg.inner_text('#btnTime'), '時間調到 20:00：太陽在地平線下、右下角按鈕顯示 20:00')
    await shot('night')
    await pg.evaluate("document.querySelector('#btnTime').click()")
    await pg.wait_for_timeout(500)
    tb = await pg.evaluate("(() => { const r = document.querySelector('#timeBox').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, r.width] })()")
    check(tb[4] > 200 and tb[0] >= -1 and tb[1] >= -1 and tb[2] <= vw + 1 and tb[3] <= vh + 1, '時間面板打得開，而且完整在畫面內')
    await pg.evaluate("document.querySelector('#btnTime').click(); __xlq.setTime(10.5, 0)")
    await pg.wait_for_timeout(500)

    # ── v0.7 私房景點：平常不顯示；按左側「私房」才出現星號圖釘與清單；卡片有來源與可信度；可以直接加進某一天
    ng = await pg.evaluate("__xlq.SPOTS.filter(s => s.gem).length")
    check(ng >= 12 and await pg.locator('.mk.gem').count() == 0, f'{ng} 個私房景點平常不顯示在地圖上')
    await pg.evaluate("document.querySelector('#rail [data-x=gems]').click()")
    await pg.wait_for_timeout(2200)
    check(await pg.locator('.mk.gem').count() == ng and await pg.locator('.dcard.gem').count() == ng and '私房' in await pg.inner_text('#dayTitle'), '按「私房」：星號圖釘與清單都出現')
    check(await pg.evaluate("__xlq.SPOTS.filter(s => s.gem).every(s => s.refs && s.refs.length && s.conf && s.src)") is True, '每個私房景點都有來源連結、可信度與座標來源')
    await shot('gems')
    await pg.evaluate("document.querySelector('.dcard.gem[data-id=g_lingshan]').click()")
    await pg.wait_for_timeout(1600)
    g = await pg.inner_text('#modal')
    check(all(k in g for k in ['靈山寺', '來源', '可信度', '加進哪一天']) and await pg.locator('#modal .grefs a').count() >= 2, '私房景點卡片有來源連結、可信度、加進哪一天')
    await pg.evaluate("document.querySelector('#modal .addto button[data-d=\"2\"]').click()")
    await pg.wait_for_timeout(700)
    check(await pg.evaluate("__xlq.state.days[2].stops.some(s => s.s === 'g_lingshan')") is True, '可以把私房景點加進某一天')
    await pg.evaluate("__xlq.state.days[2].stops = __xlq.state.days[2].stops.filter(s => s.s !== 'g_lingshan'); __xlq.setDay(-1)")
    await pg.wait_for_timeout(1200)
    check(await pg.locator('.mk.gem').count() == 0 and await pg.locator('#modal.open').count() == 0, '離開「私房」後星號圖釘收起來')

    # ── v0.7 拍照指南：每天的光線時間、D5600、底片；「在 3D 裡看」會把時間調過去
    await pg.evaluate("document.querySelector('#rail [data-x=photo]').click()")
    await pg.wait_for_timeout(1500)
    g = await pg.inner_text('#modal')
    check(all(k in g for k in ['這趟每天的光線時間', 'Nikon D5600', '底片相機', '資料來源', '17:44']), '拍照指南有光線時間、D5600、底片相機與來源（1/29 日落 17:44）')
    check(await pg.locator('#modal table.lt tr').count() == 7 and await pg.locator('#modal .srcs a').count() >= 20 and await pg.locator('#modal .rc').count() >= 10, '指南有 6 天的光線表、情境卡片與來源連結')
    gb = await pg.evaluate("(() => { const r = document.querySelector('#card').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()")
    check(gb[0] >= -1 and gb[1] >= -1 and gb[2] <= vw + 1 and gb[3] <= vh + 1, '拍照指南視窗完整在畫面內')
    await shot('photo-guide')
    await pg.evaluate("document.querySelector('#modal button[data-pl$=sunset]').click()")
    await pg.wait_for_timeout(2600)
    check(await pg.locator('#modal.open').count() == 0 and 17 < await pg.evaluate('__xlq.tod.h') < 17.9, '「在 3D 裡看」：關掉指南並把時間調到傍晚')
    await shot('photo-preview')
    await pg.evaluate('__xlq.setTime(10.5, 0)')
    await pg.wait_for_timeout(400)

    # ── v0.7 回憶：放一張自己的照片 → 景點上方出現拍立得、卡片裡排第一張；匯出備份再匯入，照片還在
    await pg.evaluate("""(async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); g.fillStyle = '#2a8fbf'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(320, 240, 120, 0, 7); g.fill();
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); window.__n = await __xlq.addPhotos('vase', [new File([blob], 'test.jpg', { type: 'image/jpeg' })]); })()""")
    await pg.wait_for_timeout(1200)
    check(await pg.evaluate('__xlq.album.list.length') == 1 and await pg.evaluate('__xlq.stands.length') == 1, '加入一張自己的照片：相簿 1 張、地圖上 1 個拍立得立牌')
    await pg.evaluate("__xlq.openModal('vase')")
    await pg.wait_for_timeout(900)
    check(await pg.locator('#modal .slide.own').count() == 1 and await pg.evaluate("document.querySelector('#modal .slide').classList.contains('own')") is True, '景點卡片把自己的照片排在最前面')
    await shot('own-photo')
    await pg.keyboard.press('Escape')
    await pg.evaluate("document.querySelector('#btnMem').click()")
    await pg.wait_for_timeout(900)
    check(await pg.locator('#modal.open #card.guide').count() == 1 and '回憶' in await pg.inner_text('#modal'), '上方「回憶」打開相簿')
    gb = await pg.evaluate("(() => { const r = document.querySelector('#card').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()")
    check(gb[0] >= -1 and gb[1] >= -1 and gb[2] <= vw + 1 and gb[3] <= vh + 1, '相簿視窗完整在畫面內')
    await shot('album')
    await pg.keyboard.press('Escape')
    rt = await pg.evaluate("""(async () => { const blob = await __xlq.exportAlbum(), id = __xlq.album.list[0].id; await __xlq.toggleVisit('vase');
      const size = blob.size; for (const p of [...__xlq.album.list]) await __xlq.dbDel(p.id); await __xlq.loadAlbum(); const gone = __xlq.album.list.length;
      const n = await __xlq.importAlbum(new File([blob], 'b.zip')); await new Promise(r => setTimeout(r, 400)); return { size, gone, n, back: __xlq.album.list.length, same: __xlq.album.list[0] && __xlq.album.list[0].id === id, spot: __xlq.album.list[0] && __xlq.album.list[0].spot }; })()""")
    check(rt['size'] > 2000 and rt['gone'] == 0 and rt['n'] == 1 and rt['back'] == 1 and rt['same'] and rt['spot'] == 'vase', f'匯出備份 → 刪掉 → 匯入：照片回來了（{rt}）')
    # 回憶放映：開始後進入放映狀態，可以結束
    await pg.evaluate("void __xlq.startMemories('vase')")
    await pg.wait_for_timeout(4500)
    check(await pg.evaluate('__xlq.mem.on') is True and await pg.evaluate('__xlq.state.cine') is True, '回憶放映播放中')
    await shot('memories')
    await pg.evaluate('__xlq.stopCine()')
    await pg.wait_for_timeout(700)
    check(await pg.evaluate('__xlq.mem.on') is False and await pg.evaluate('__xlq.state.cine') is False, '回憶放映可以結束')
    await pg.evaluate("(async () => { for (const p of [...__xlq.album.list]) await __xlq.dbDel(p.id); if (__xlq.album.visited.vase) await __xlq.toggleVisit('vase'); await __xlq.loadAlbum(); })()")
    await pg.wait_for_timeout(500)

    # ── v0.7 多趟旅程：新增一趟 → 切過去是空行程 → 切回來原行程還在 → 刪掉
    n0 = await pg.evaluate('__xlq.state.days.map(d => d.stops.length).join()')
    tid = await pg.evaluate("(() => { const t = __xlq.newTrip('測試旅程', '2027-07-10', 3); return t && t.id; })()")
    await pg.wait_for_timeout(1500)
    check(bool(tid) and await pg.evaluate('__xlq.trip.id') == tid and await pg.evaluate('__xlq.state.days.length') == 3 and '測試旅程' in await pg.inner_text('#tripName'), '新增旅程並切換過去（3 天、空行程）')
    check('7/10' in await pg.inner_text('#rail'), '左側日期換成新旅程的日期')
    await shot('new-trip')
    await pg.evaluate("__xlq.switchTrip('liuqiu-2027-01', true)")
    await pg.wait_for_timeout(1500)
    check(await pg.evaluate('__xlq.state.days.map(d => d.stops.length).join()') == n0, '切回原本的旅程，行程原封不動')
    check(await pg.evaluate(f"__xlq.removeTrip('{tid}')") is True and await pg.evaluate(f"__xlq.listTrips().some(t => t.id === '{tid}')") is False, '可以刪除自己新增的旅程')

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
        await run(b, 'landscape', {'width': 844, 'height': 390}, True, fails, errors)     # 手機橫放
        await run(b, 'tablet', {'width': 820, 'height': 1180}, True, fails, errors)        # 平板直放
        await b.close()
    print('JS 錯誤：', errors or '無')
    print('未通過：', fails or '無')
    sys.exit(1 if errors or fails else 0)


asyncio.run(main())
