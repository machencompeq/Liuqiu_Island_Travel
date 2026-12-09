#!/usr/bin/env python3
"""把 index.html + src/*.css/js + assets 打包成一個可直接分享的單一 HTML（dist/xiaoliuqiu-3d-guide.html）。

用法：python3 tools/build_single.py
注意：Three.js / GSAP / 3d-tiles-renderer 仍從 jsDelivr CDN 載入；圖片轉成 data URI。
"""
import base64, re, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
html = (ROOT / 'index.html').read_text(encoding='utf-8')
css = (ROOT / 'src/styles.css').read_text(encoding='utf-8')
data = (ROOT / 'src/data.js').read_text(encoding='utf-8')
app = (ROOT / 'src/app.js').read_text(encoding='utf-8')

data = re.sub(r'^export const ', 'const ', data, flags=re.M)
app = re.sub(r"^import \{[^}]*\} from '\./data\.js';\n", '', app, flags=re.M)
# app.js 開頭的 three import 要放在最前面，資料接在後面
imports = ''.join(re.findall(r"^import .*?;\n", app, flags=re.M))
app_body = re.sub(r"^import .*?;\n", '', app, flags=re.M)
module = imports + '\n' + data + '\n' + app_body

for p in sorted((ROOT / 'assets').glob('*')):
    mime = {'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'}.get(p.suffix.lower())
    if mime:
        uri = f'data:{mime};base64,' + base64.b64encode(p.read_bytes()).decode()
        module = module.replace(f'assets/{p.name}', uri)

html = html.replace('<link rel="stylesheet" href="src/styles.css" />', '<style>\n' + css + '</style>')
html = html.replace('<script type="module" src="src/app.js"></script>', '<script type="module">\n' + module + '</script>')
out = ROOT / 'dist/xiaoliuqiu-3d-guide.html'
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding='utf-8')
print(f'wrote {out.relative_to(ROOT)} ({out.stat().st_size/1024:.0f} KB)')
