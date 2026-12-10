#!/usr/bin/env python3
"""把真實地理資料「烘焙」成靜態檔，網頁執行時就不用再連 OSM／高程伺服器。

來源（都要標示出處，見 index.html 右下 #attr）：
  - OpenStreetMap（ODbL）：道路、海岸線、建築輪廓、交通船航線、水域／綠地
  - AWS Terrain Tiles（Terrarium，SRTM 等）：高程

輸出：
  src/geo.js                向量資料（公尺整數座標，原點 = CONFIG.ORIGIN，x 向東、z 向南）
  assets/geo/island.png     512²：R,G = 海岸距離場（16 bit，0.2 m）、B = 高度（0.5 m）
  assets/geo/donggang.png   512²：R = 陸地遮罩（255 = 陸）
  assets/geo/region.png     512²：R,G = 高度（16 bit，公尺）— 遠景台灣本島

用法：python tools/bake_geo.py          （下載的原始檔快取在 tools/cache/，可加 --refresh 重抓）
"""
import io, json, math, pathlib, sys, time, urllib.request, xml.etree.ElementTree as ET
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / 'tools/cache'; CACHE.mkdir(exist_ok=True)
OUT_IMG = ROOT / 'assets/geo'; OUT_IMG.mkdir(parents=True, exist_ok=True)
UA = {'User-Agent': 'travel-guide-builder/1.0'}
REFRESH = '--refresh' in sys.argv

ORIGIN = (22.3395, 120.3715)                       # 必須和 src/data.js 的 CONFIG.ORIGIN 一致
M_LAT, M_LON = 110574.0, 111320.0 * math.cos(math.radians(ORIGIN[0]))
ISLAND_OSM = (120.345, 22.314, 120.397, 22.364)     # w, s, e, n
DG = dict(w=120.430, s=22.432, e=120.484, n=22.476)  # 東港＋大鵬灣
REGION = dict(w=120.15, s=22.10, e=120.85, n=22.80)  # 遠景
G_HALF = 2600                                        # 島嶼柵格範圍：±2600 m
N = 512

def to_m(lat, lon): return ((lon - ORIGIN[1]) * M_LON, -(lat - ORIGIN[0]) * M_LAT)
def fetch(url, path, tries=4):
    if path.exists() and not REFRESH: return path.read_bytes()
    for k in range(tries):
        try:
            data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180).read()
            path.write_bytes(data); return data
        except Exception as e:
            print('  retry', url[:80], e); time.sleep(3 * (k + 1))
    raise SystemExit('下載失敗：' + url)

# ---------------------------------------------------------------- OSM 解析
def load_osm(name, bbox):
    w, s, e, n = bbox
    raw = fetch(f'https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}', CACHE / f'{name}.osm')
    root = ET.fromstring(raw)
    nodes = {nd.get('id'): to_m(float(nd.get('lat')), float(nd.get('lon'))) for nd in root.iter('node')}
    ways = {}
    for wy in root.iter('way'):
        refs = [x.get('ref') for x in wy.findall('nd') if x.get('ref') in nodes]
        ways[wy.get('id')] = (refs, {t.get('k'): t.get('v') for t in wy.findall('tag')})
    rels = []
    for r in root.iter('relation'):
        tags = {t.get('k'): t.get('v') for t in r.findall('tag')}
        rels.append(([(m.get('ref'), m.get('role')) for m in r.findall('member') if m.get('type') == 'way'], tags))
    return nodes, ways, rels

def dp(pts, tol):
    """Douglas–Peucker 簡化（保留頭尾）。"""
    if len(pts) < 3: return pts
    if pts[0] == pts[-1]:        # 封閉環：從離起點最遠的點切成兩半再各自簡化
        k = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
        return dp(pts[:k + 1], tol)[:-1] + dp(pts[k:], tol)
    keep = [False] * len(pts); keep[0] = keep[-1] = True; stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop(); ax, az = pts[a]; bx, bz = pts[b]; dx, dz = bx - ax, bz - az; L = math.hypot(dx, dz) or 1e-9
        best, bi = 0, -1
        for i in range(a + 1, b):
            d = abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / L
            if d > best: best, bi = d, i
        if best > tol: keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]

ROAD_CLASS = {'motorway': 0, 'trunk': 0, 'primary': 0, 'secondary': 0, 'tertiary': 0, 'primary_link': 0, 'secondary_link': 0, 'tertiary_link': 0, 'unclassified': 0,
              'residential': 1, 'living_street': 1, 'service': 2, 'track': 2,
              'footway': 3, 'path': 3, 'steps': 3, 'pedestrian': 3, 'cycleway': 3}

def roads(nodes, ways, keep_foot, inside):
    sel = []
    for refs, t in ways.values():
        c = ROAD_CLASS.get(t.get('highway'))
        if c is None or len(refs) < 2 or t.get('area') == 'yes': continue
        if c == 3 and not keep_foot: continue
        if c == 2 and t.get('service') in ('parking_aisle', 'driveway') and not keep_foot: continue
        if not any(inside(*nodes[r]) for r in refs): continue
        sel.append((c, refs))
    use = {}
    for _, refs in sel:
        for i, r in enumerate(refs): use[r] = use.get(r, 0) + (2 if i in (0, len(refs) - 1) else 1)
    out = [[] for _ in range(4)]
    for c, refs in sel:
        start = 0
        for i in range(1, len(refs)):
            if use[refs[i]] > 1 or i == len(refs) - 1:      # 在路口切段，路口節點一定保留 → 執行時靠座標相同接成路網
                seg = dp([nodes[r] for r in refs[start:i + 1]], 1.5)
                out[c].append([round(v) for p in seg for v in p]); start = i
    return out

def stitch(lines):
    """把頭尾相接的折線接成環／長線。"""
    lines = [list(l) for l in lines if len(l) > 1]; rings = []
    while lines:
        cur = lines.pop(0); grown = True
        while grown and cur[0] != cur[-1]:
            grown = False
            for i, l in enumerate(lines):
                if l[0] == cur[-1]: cur += l[1:]
                elif l[-1] == cur[-1]: cur += l[-2::-1]
                elif l[-1] == cur[0]: cur = l[:-1] + cur
                elif l[0] == cur[0]: cur = l[::-1][:-1] + cur
                else: continue
                lines.pop(i); grown = True; break
        rings.append(cur)
    return rings

def polys(nodes, ways, rels, pred, tol, min_area):
    res = []
    def add(ring):
        if len(ring) < 4 or ring[0] != ring[-1]: return
        pts = [nodes[r] for r in ring]
        area = abs(sum(pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1] for i in range(len(pts) - 1))) / 2
        if area >= min_area:
            s = dp(pts, tol)
            if len(s) >= 4: res.append([round(v) for p in s[:-1] for v in p])
    for refs, t in ways.values():
        if pred(t): add(refs)
    for members, t in rels:
        if t.get('type') == 'multipolygon' and pred(t):
            for ring in stitch([ways[r][0] for r, role in members if role != 'inner' and r in ways]): add(ring)
    return res

# ---------------------------------------------------------------- 高程圖磚
def lon2tx(lon, z): return (lon + 180) / 360 * 2 ** z
def lat2ty(lat, z): r = math.radians(lat); return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z
def dem_sampler(z, w, s, e, n):
    x0, x1, y0, y1 = int(lon2tx(w, z)), int(lon2tx(e, z)), int(lat2ty(n, z)), int(lat2ty(s, z))
    H = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            raw = fetch(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', CACHE / f'dem_{z}_{x}_{y}.png')
            a = np.asarray(Image.open(io.BytesIO(raw)).convert('RGB'), np.float32)
            H[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    def sample(lat, lon):       # 雙線性；lat/lon 為 numpy 陣列
        fx = (np.vectorize(lambda v: lon2tx(v, z))(lon) - x0) * 256 - .5; fy = (np.vectorize(lambda v: lat2ty(v, z))(lat) - y0) * 256 - .5
        fx = np.clip(fx, 0, H.shape[1] - 1.001); fy = np.clip(fy, 0, H.shape[0] - 1.001); i = fx.astype(int); j = fy.astype(int); tx = fx - i; ty = fy - j
        return (H[j, i] * (1 - tx) + H[j, i + 1] * tx) * (1 - ty) + (H[j + 1, i] * (1 - tx) + H[j + 1, i + 1] * tx) * ty
    return sample

# ================================================================ 1. 小琉球
print('小琉球：OSM')
nodes, ways, rels = load_osm('island', ISLAND_OSM)
in_island = lambda x, z: abs(x) < G_HALF and abs(z) < G_HALF
coast_rings = stitch([refs for refs, t in ways.values() if t.get('natural') == 'coastline'])
coast_rings = [r for r in coast_rings if r[0] == r[-1] and len(r) > 20]
assert coast_rings, '找不到封閉的海岸線'
coast_ring = max(coast_rings, key=len)
coast_full = [nodes[r] for r in coast_ring]
coast = dp(coast_full, 1.0)[:-1]
isl_roads = roads(nodes, ways, True, in_island)
buildings = []
for refs, t in ways.values():
    if 'building' in t and len(refs) >= 4 and refs[0] == refs[-1]:
        pts = dp([nodes[r] for r in refs], .8)[:-1]
        if len(pts) < 3: continue
        area = abs(sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))) / 2
        if area < 14 or not in_island(*pts[0]): continue
        try: lv = max(1, min(8, round(float(t.get('building:levels', 0)))))
        except ValueError: lv = 0
        buildings.append([lv] + [round(v) for p in pts for v in p])
green = polys(nodes, ways, rels, lambda t: t.get('natural') in ('wood', 'scrub') or t.get('landuse') in ('forest', 'orchard', 'grass', 'meadow'), 3, 400)
sand = polys(nodes, ways, rels, lambda t: t.get('natural') in ('beach', 'sand', 'shingle'), 2, 200)
isl_water = polys(nodes, ways, rels, lambda t: t.get('natural') == 'water' or t.get('leisure') == 'marina', 2, 300)
ferry = next(([nodes[r] for r in refs] for refs, t in ways.values() if t.get('route') == 'ferry' and '白沙' in t.get('name', '') and '東港' in t.get('name', '')), None)
if ferry and ferry[0][1] > ferry[-1][1]: ferry.reverse()          # 統一成 東港（北）→ 白沙（南）
print(f'  海岸線 {len(coast)} 點｜道路段 {[len(c) for c in isl_roads]}｜建築 {len(buildings)}｜綠地 {len(green)}｜沙灘 {len(sand)}｜航線 {len(ferry or [])} 點')

print('小琉球：距離場＋高程')
xs = np.linspace(-G_HALF, G_HALF, N); X, Z = np.meshgrid(xs, xs)
cp = np.array(coast_full, np.float64); A = cp[:-1]; B = cp[1:]
D2 = np.full(X.shape, 1e18)
for a, b in zip(A, B):
    d = b - a; L2 = float(d @ d) or 1e-9
    t = np.clip(((X - a[0]) * d[0] + (Z - a[1]) * d[1]) / L2, 0, 1)
    D2 = np.minimum(D2, (a[0] + d[0] * t - X) ** 2 + (a[1] + d[1] * t - Z) ** 2)
SS = 4; m = Image.new('L', (N * SS, N * SS), 0)
px = lambda p: ((p[0] + G_HALF) / (2 * G_HALF) * (N * SS - SS) + SS / 2 - .5, (p[1] + G_HALF) / (2 * G_HALF) * (N * SS - SS) + SS / 2 - .5)
ImageDraw.Draw(m).polygon([px(p) for p in coast_full], fill=255)
inside = np.asarray(m.resize((N, N), Image.BOX)) > 127
sdf = np.where(inside, 1, -1) * np.sqrt(D2)                       # 公尺；陸地為正
v = np.clip(np.round(sdf * 5) + 32768, 0, 65535).astype(np.uint32)
lat = ORIGIN[0] - Z / M_LAT; lon = ORIGIN[1] + X / M_LON
h = dem_sampler(14, ISLAND_OSM[0] - .01, ISLAND_OSM[1] - .01, ISLAND_OSM[2] + .01, ISLAND_OSM[3] + .01)(lat, lon)
h = np.where(inside, np.clip(h, 0, 127), 0)
k = np.array([1, 4, 6, 4, 1], np.float64) / 16                     # 輕微平滑，去掉 SRTM 的階梯
for ax in (0, 1): h = sum(w * np.roll(h, i - 2, ax) for i, w in enumerate(k))
img = np.dstack([v >> 8, v & 255, np.clip(np.round(h * 2), 0, 255)]).astype(np.uint8)
Image.fromarray(img, 'RGB').save(OUT_IMG / 'island.png', optimize=True)
print(f'  最高點 {h.max():.1f} m')

# ================================================================ 2. 東港＋大鵬灣
print('東港：OSM')
dn, dw, dr = load_osm('donggang', (DG['w'], DG['s'], DG['e'], DG['n']))
x0, z0 = to_m(DG['n'], DG['w']); x1, z1 = to_m(DG['s'], DG['e'])
in_dg = lambda x, z: x0 - 150 < x < x1 + 150 and z0 - 150 < z < z1 + 150
dg_roads = roads(dn, dw, False, in_dg)
dg_water = polys(dn, dw, dr, lambda t: t.get('natural') in ('water', 'bay') or t.get('waterway') == 'riverbank' or t.get('landuse') in ('basin', 'reservoir'), 4, 1500)
dg_green = polys(dn, dw, dr, lambda t: t.get('leisure') == 'park' or t.get('natural') in ('wood', 'scrub', 'wetland') or t.get('landuse') in ('forest', 'grass'), 5, 2000)
P = lambda p: ((p[0] - x0) / (x1 - x0) * (N * 2 - 1), (p[1] - z0) / (z1 - z0) * (N * 2 - 1))
mask = Image.new('L', (N * 2, N * 2), 255); dr_ = ImageDraw.Draw(mask)
for refs, t in dw.values():
    if t.get('natural') == 'coastline': dr_.line([P(dn[r]) for r in refs], fill=0, width=3)
ImageDraw.floodfill(mask, (2, N * 2 - 3), 0)                          # 西南角一定是海
if mask.getpixel((N * 2 - 3, 2)) == 0: raise SystemExit('海岸線沒有封住，淹到陸地了')
for poly in dg_water:
    if len(poly) >= 6: dr_.polygon([P((poly[i], poly[i + 1])) for i in range(0, len(poly), 2)], fill=0)
for refs, t in dw.values():                                           # 防波堤、碼頭畫回陸地
    if t.get('man_made') in ('breakwater', 'pier', 'groyne') and len(refs) > 1:
        pts = [P(dn[r]) for r in refs]
        if refs[0] == refs[-1] and len(refs) > 3: dr_.polygon(pts, fill=255)
        else: dr_.line(pts, fill=255, width=3)
mask = mask.filter(ImageFilter.GaussianBlur(1.6)).resize((N, N), Image.LANCZOS)
Image.merge('RGB', [mask, Image.new('L', (N, N), 0), Image.new('L', (N, N), 0)]).save(OUT_IMG / 'donggang.png', optimize=True)
print(f'  道路段 {[len(c) for c in dg_roads]}｜水域 {len(dg_water)}｜綠地 {len(dg_green)}')

# ================================================================ 3. 遠景高程
print('遠景：高程')
la = np.linspace(REGION['n'], REGION['s'], N); lo = np.linspace(REGION['w'], REGION['e'], N); LO, LA = np.meshgrid(lo, la)
rh = np.clip(dem_sampler(10, REGION['w'], REGION['s'], REGION['e'], REGION['n'])(LA, LO), 0, 4000)
rv = np.round(rh).astype(np.uint32)
Image.fromarray(np.dstack([rv >> 8, rv & 255, np.zeros_like(rv)]).astype(np.uint8), 'RGB').save(OUT_IMG / 'region.png', optimize=True)
print(f'  最高 {rh.max():.0f} m')

# ================================================================ 輸出 geo.js
def js(o): return json.dumps(o, separators=(',', ':'))
flat = lambda pts: [round(v) for p in pts for v in p]
src = f'''/**
 * 小琉球 3D 互動旅遊手冊：地理資料（由 tools/bake_geo.py 產生，請勿手改）
 * 座標單位：公尺整數；原點 = CONFIG.ORIGIN；x 向東、z 向南。折線 = [x0,z0,x1,z1,…]。
 * 資料來源：© OpenStreetMap contributors（ODbL）；高程 AWS Terrain Tiles。
 */
export const GEO = {{
  island: {{ half: {G_HALF}, raster: 'assets/geo/island.png' }},
  donggang: {{ bbox: {js(DG)}, raster: 'assets/geo/donggang.png' }},
  region: {{ bbox: {js(REGION)}, raster: 'assets/geo/region.png' }},
  // 海岸線（封閉環）
  coast: {js(flat(coast))},
  // 道路：依等級分 4 組［0 主要道路｜1 巷道｜2 產業道路／車道｜3 步道階梯］，已在路口切段
  roads: {js(isl_roads)},
  dgRoads: {js(dg_roads)},
  // 建築輪廓：[樓層(0=未知), x0,z0, x1,z1, …]
  buildings: {js(buildings)},
  green: {js(green)}, sand: {js(sand)}, water: {js(isl_water)},
  dgWater: {js(dg_water)}, dgGreen: {js(dg_green)},
  // 東港 → 白沙尾 交通船航線
  ferry: {js(flat(ferry or []))}
}};
'''
(ROOT / 'src/geo.js').write_text(src, encoding='utf-8')
print(f'wrote src/geo.js ({len(src) / 1024:.0f} KB)｜' + '｜'.join(f'{p.name} {p.stat().st_size / 1024:.0f} KB' for p in sorted(OUT_IMG.glob('*.png'))))
