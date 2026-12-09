#!/usr/bin/env python3
"""產生「假的」衛星與高程圖磚，讓沒有網路的環境也能測試衛星／高程流程。

輸出到 tools/fake-tiles/{sat,dem}/...，smoke_test.py 會把 Esri 與 AWS 的請求導到這裡。
島形取自 src/data.js 的 COASTLINE；高程是「中央高、海岸低」的示意，不是真實資料。
用法：python3 tools/make_fake_tiles.py
"""
import math, os, re, json, pathlib
import numpy as np
from PIL import Image
from matplotlib.path import Path

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'tools/fake-tiles'
src = (ROOT / 'src/data.js').read_text(encoding='utf-8')
coast = json.loads(re.search(r'export const COASTLINE = (\[.*?\]);', src, re.S).group(1))
bbox = re.search(r'ISLAND_BBOX: \{ n:([\d.]+), s:([\d.]+), w:([\d.]+), e:([\d.]+) \}', src).groups()
ISL = tuple(map(float, bbox))  # n, s, w, e
P = Path([(lo, la) for la, lo in coast])

def lon2tx(lon, z): return (lon + 180) / 360 * 2 ** z
def lat2ty(lat, z): r = math.radians(lat); return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z
def tx2lon(x, z): return x / 2 ** z * 360 - 180
def ty2lat(y, z): return math.degrees(math.atan(math.sinh(math.pi - 2 * math.pi * y / 2 ** z)))
def tiles(bb, z):
    n, s, w, e = bb
    for x in range(int(lon2tx(w, z)), int(lon2tx(e, z)) + 1):
        for y in range(int(lat2ty(n, z)), int(lat2ty(s, z)) + 1):
            yield x, y
def grid(z, x, y):
    xs = np.array([tx2lon(x + (i + .5) / 256, z) for i in range(256)])
    ys = np.array([ty2lat(y + (j + .5) / 256, z) for j in range(256)])
    LO, LA = np.meshgrid(xs, ys)
    inside = P.contains_points(np.c_[LO.ravel(), LA.ravel()]).reshape(256, 256)
    d = np.hypot((LO - 120.3715) * 103000, (LA - 22.3395) * 110574)
    return LO, LA, inside, d

for x, y in tiles(ISL, 14):  # 高程：Terrarium 編碼 h = R*256 + G + B/256 - 32768
    LO, LA, ins, d = grid(14, x, y)
    h = np.where(ins, 5 + 70 * np.clip(1 - d / 1900, 0, 1), -8.0)
    v = h + 32768; R = np.floor(v / 256); G = np.floor(v - R * 256); B = np.floor((v - np.floor(v)) * 256)
    (OUT / f'dem/14/{x}').mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.dstack([R, G, B]).astype(np.uint8)).save(OUT / f'dem/14/{x}/{y}.png')

def sat(bb, z):
    for x, y in tiles(bb, z):
        LO, LA, ins, d = grid(z, x, y); n = (np.sin(LO * 9000) * np.cos(LA * 8000) + 1) / 2
        img = np.where(ins[..., None], np.dstack([70 + 60 * n, 110 + 50 * n, 60 + 20 * n]), np.dstack([20 + 0 * n, 90 + 30 * n, 130 + 40 * n]))
        (OUT / f'sat/{z}/{y}').mkdir(parents=True, exist_ok=True)
        Image.fromarray(img.astype(np.uint8)).save(OUT / f'sat/{z}/{y}/{x}.jpg')
sat(ISL, 16)
c = (22.4560, 120.4525); rm = 75 / 0.3 * 10; dLat = rm / 110574; dLon = rm / (111320 * math.cos(math.radians(c[0])))
sat((c[0] + dLat, c[0] - dLat, c[1] - dLon, c[1] + dLon), 15)
print('fake tiles ->', OUT.relative_to(ROOT), sum(len(f) for _, _, f in os.walk(OUT)), 'files')
