#!/usr/bin/env python3
"""把 App「回憶 → 匯出備份」的 zip 烘進網站，讓每台裝置打開都看得到。

    python tools/add_memories.py xlq-album-liuqiu-2027-01-20270205.zip   # 可以一次給好幾個
    python tools/add_memories.py --list                                   # 看目前烘了什麼
    python tools/add_memories.py --remove <旅程 id>                        # 把某趟旅程的照片與紀錄拿掉

做的事
    * 照片 → assets/memories/<旅程 id>/<照片 id>.jpg 與 <照片 id>_t.jpg（縮圖）。
      會用 Pillow 重新存一次，確保沒有 EXIF（GPS 定位、相機序號）。
    * 旅程、行程、打卡、照片清單 → src/album.js（ALBUM，自動產生，不要手改）。
    * 同一張照片（同 id）重複匯入只會留一份；還沒指定景點的照片不會烘進去。

⚠ 這個 repo 是公開的。照片一旦 commit 並 push，任何人都看得到，也很難真的從網路上收回。
  這支程式只改本機檔案，不會 commit 也不會 push。
"""
import io
import json
import pathlib
import re
import shutil
import sys
import zipfile

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
ALBUM_JS = ROOT / 'src/album.js'
OUT = ROOT / 'assets/memories'
BUILTIN = 'liuqiu-2027-01'
HEAD = ('// 自動產生（tools/add_memories.py），不要手改。\n'
        '// 內容：從 App 的「匯出備份」烘進網站的旅程、自己拍的照片、打卡紀錄。\n'
        '// ⚠ 這個 repo 是公開的：放進這裡與 assets/memories/ 的照片，push 之後任何人都看得到。\n')
SAFE = re.compile(r'^[A-Za-z0-9_-]{1,80}$')


def load():
    m = re.search(r'^export const ALBUM = (.*);\s*$', ALBUM_JS.read_text(encoding='utf-8'), re.M)
    a = json.loads(m.group(1)) if m else {}
    return {'trips': a.get('trips', []), 'photos': a.get('photos', {}), 'visited': a.get('visited', {})}


def save(a):
    ALBUM_JS.write_text(HEAD + 'export const ALBUM = ' + json.dumps(a, ensure_ascii=False) + ';\n', encoding='utf-8', newline='\n')


def spot_ids():
    return set(re.findall(r"\{\s*id:'([A-Za-z0-9_-]+)'", (ROOT / 'src/data.js').read_text(encoding='utf-8')))


def clean_jpeg(data, dest, max_side=None):
    """重新存成沒有 EXIF 的 JPEG；回傳 (寬, 高)"""
    im = Image.open(io.BytesIO(data)).convert('RGB')
    if max_side and max(im.size) > max_side:
        im.thumbnail((max_side, max_side), Image.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest, 'JPEG', quality=86, optimize=True)
    return im.size


def add_zip(path, album, spots):
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        if 'album.json' not in names:
            print(f'  略過 {path}：裡面沒有 album.json，不是這個手冊匯出的備份')
            return 0
        meta = json.loads(z.read('album.json').decode('utf-8'))
        trip = meta.get('trip') or {}
        tid = trip.get('id', '')
        if meta.get('app') != 'xlq3d' or not SAFE.match(tid):
            print(f'  略過 {path}：格式不對')
            return 0
        if tid != BUILTIN:                                   # 內建旅程的行程在 data.js，不用存
            days = [{'md': d.get('md', ''), 'wd': d.get('wd', ''), 'title': d.get('title', ''),
                     'stops': [st for st in d.get('stops', []) if st.get('s') in spots]} for d in trip.get('days', [])]
            album['trips'] = [t for t in album['trips'] if t.get('id') != tid] + [{'id': tid, 'title': trip.get('title', tid), 'start': trip.get('start', ''), 'days': days}]
        by = album['photos'].setdefault(tid, {})
        have = {p['id'] for l in by.values() for p in l}
        n = loose = 0
        for p in meta.get('photos', []):
            pid, spot = p.get('id', ''), p.get('spot', '')
            if not SAFE.match(pid) or f'photos/{pid}.jpg' not in names:
                continue
            if spot not in spots:
                loose += 1
                continue
            if pid in have:
                for l in by.values():                        # 已經有：只更新說明、時間、景點
                    l[:] = [q for q in l if q['id'] != pid]
            raw = z.read(f'photos/{pid}.jpg')
            w, h = clean_jpeg(raw, OUT / tid / f'{pid}.jpg')
            clean_jpeg(z.read(f'thumbs/{pid}.jpg') if f'thumbs/{pid}.jpg' in names else raw, OUT / tid / f'{pid}_t.jpg', 480)
            by.setdefault(spot, []).append({'id': pid, 'src': f'assets/memories/{tid}/{pid}.jpg', 'th': f'assets/memories/{tid}/{pid}_t.jpg',
                                            't': p.get('t') or 0, 'cap': p.get('cap', ''), 'w': w, 'h': h})
            n += 1
        for l in by.values():
            l.sort(key=lambda q: q.get('t') or 0)
        album['photos'][tid] = {k: v for k, v in by.items() if v}
        vis = album['visited'].setdefault(tid, {})
        for k, t in (meta.get('visited') or {}).items():
            if k in spots and t:
                vis[k] = t
        print(f'  {path}：「{trip.get("title", tid)}」加入 {n} 張' + (f'，{loose} 張還沒指定景點所以沒放（先在 App 裡指定再匯出）' if loose else ''))
        return n


def main():
    args = sys.argv[1:]
    album = load()
    if not args or args[0] in ('-h', '--help'):
        print(__doc__)
        return
    if args[0] == '--list':
        for tid, by in album['photos'].items():
            print(f'{tid}：{sum(len(v) for v in by.values())} 張照片、{len(by)} 個景點、打卡 {len(album["visited"].get(tid, {}))} 站')
        for t in album['trips']:
            print(f'旅程 {t["id"]}：{t["title"]}（{t["start"]}，{len(t["days"])} 天）')
        if not album['photos'] and not album['trips']:
            print('目前沒有烘進網站的照片或旅程。')
        return
    if args[0] == '--remove':
        tid = args[1] if len(args) > 1 else ''
        if not SAFE.match(tid):
            sys.exit('請給旅程 id（用 --list 看）')
        album['photos'].pop(tid, None)
        album['visited'].pop(tid, None)
        album['trips'] = [t for t in album['trips'] if t.get('id') != tid]
        shutil.rmtree(OUT / tid, ignore_errors=True)
        save(album)
        print(f'已移除 {tid}（本機檔案）。已經 push 過的照片還在 git 歷史裡。')
        return
    spots = spot_ids()
    total = sum(add_zip(pathlib.Path(a), album, spots) for a in args)
    save(album)
    print(f'完成：共加入 {total} 張 → assets/memories/、src/album.js')
    print('⚠ 這個 repo 是公開的。assets/memories/ 預設被 .gitignore 擋住，照片不會進 git；')
    print('  在這種狀態下請不要 commit src/album.js（線上會找不到圖）。真的要公開照片，才去 .gitignore 拿掉那一行。')


if __name__ == '__main__':
    main()
