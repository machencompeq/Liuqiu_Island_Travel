#!/usr/bin/env python3
"""把整個網站打包成一個可以直接傳給別人的 HTML（dist/xiaoliuqiu-3d-guide.html）。

    python tools/build_single.py

做法
    * styles.css 內嵌成 <style>。
    * src/*.js 各自以文字形式放進頁面，啟動時轉成 blob: 模組並把彼此的 import 接起來
      （不直接把檔案接在一起，因為各模組有同名的工具函式）。
    * assets/geo/*.png（海岸距離場、高程）與 assets/binwan.jpg 轉成 data URI。
    * 景點照片不內嵌（太大），改成直接連 Wikimedia Commons 的原圖；沒網路時顯示預留圖。
    * Three.js／GSAP 仍從 jsDelivr 載入，衛星影像仍從 Esri 載入 → 開這個檔案需要網路。
"""
import base64
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
ORDER = ['data', 'geo', 'photos', 'album', 'trips', 'store', 'camera', 'models', 'app']        # 相依順序：被 import 的排前面
MIME = {'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'}


def data_uri(p):
    return f'data:{MIME[p.suffix.lower()]};base64,' + base64.b64encode(p.read_bytes()).decode()


def main():
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    css = (ROOT / 'src/styles.css').read_text(encoding='utf-8')
    mods = {}
    for name in ORDER:
        src = (ROOT / f'src/{name}.js').read_text(encoding='utf-8')
        if name == 'geo':
            for p in sorted((ROOT / 'assets/geo').glob('*.png')):
                src = src.replace(f'assets/geo/{p.name}', data_uri(p))
        if name == 'photos':
            # { src:'assets/photos/…', remote:'https://…' } → src 直接用遠端網址
            src = re.sub(r"src:'assets/photos/[^']*',\s*remote:'([^']*)'", r"src:'\1', remote:'\1'", src)
            src = src.replace('assets/binwan.jpg', data_uri(ROOT / 'assets/binwan.jpg'))
        if name == 'album':
            # 烘進網站的自己的照片是本機檔（assets/memories/…），單檔版帶不走 → 只留旅程與打卡紀錄
            m = re.search(r'export const ALBUM = (\{.*\});', src)
            assert m, 'album.js 的格式變了，請同步修改 build_single.py'
            alb = json.loads(m.group(1)); alb['photos'] = {}
            src = src[:m.start(1)] + json.dumps(alb, ensure_ascii=False) + src[m.end(1):]
        mods[name] = src

    loader = '''
const SRC = JSON.parse(document.getElementById('xlq-modules').textContent), URLS = {};
for (const name of %s) {
  const code = SRC[name].replace(/from '\\.\\/(\\w+)\\.js'/g, (m, dep) => "from '" + URLS[dep] + "'");
  URLS[name] = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
}
import(URLS.app);
''' % json.dumps(ORDER)
    payload = json.dumps(mods, ensure_ascii=False).replace('</', '<\\/')

    a = '<link rel="stylesheet" href="src/styles.css" />'
    b = '<script type="module" src="src/app.js"></script>'
    assert a in html and b in html, 'index.html 的 <link>／<script> 寫法變了，請同步修改 build_single.py'
    html = html.replace(a, '<style>\n' + css + '</style>')
    html = html.replace(b, '<script type="application/json" id="xlq-modules">' + payload + '</script>\n<script type="module">' + loader + '</script>')
    out = ROOT / 'dist/xiaoliuqiu-3d-guide.html'
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding='utf-8', newline='\n')
    print(f'wrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.0f} KB)')


if __name__ == '__main__':
    main()
