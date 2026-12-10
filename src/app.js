/**
 * 小琉球 3D 互動旅遊手冊：主程式（場景、地形、海洋、路線、標記、UI）
 * 資料在 ./data.js（行程）、./geo.js（OSM 道路／海岸線／建築）、./photos.js（照片）；
 * 攝影機在 ./camera.js、地標模型在 ./models.js。章節編號與 CLAUDE.md 的架構說明對應。
 */
import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { CONFIG, DAY_COLORS, SPOTS, ITINERARY, TURTLE_SPOTS, TURTLE_INFO, SNORKEL } from './data.js';
import { GEO } from './geo.js';
import { PHOTOS } from './photos.js';
import { MapCamera } from './camera.js';
import { BUILD, makeTurtle, ferryBoat, scooter } from './models.js';

/* =====================================================================
 * 2. 工具
 * ===================================================================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const U = CONFIG.UNIT_M, M_LAT = 110574, M_LON = 111320 * Math.cos(CONFIG.ORIGIN.lat * Math.PI / 180);
const toLocal = (lat, lon) => ({ x: (lon - CONFIG.ORIGIN.lon) * M_LON / U, z: -(lat - CONFIG.ORIGIN.lat) * M_LAT / U });
const toLatLon = (x, z) => ({ lat: CONFIG.ORIGIN.lat - z * U / M_LAT, lon: CONFIG.ORIGIN.lon + x * U / M_LON });
const hash = (x, y = 0) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const MOBILE = Math.min(innerWidth, innerHeight) <= 760, TOUCH = matchMedia('(pointer:coarse)').matches;
/** 版型（要和 styles.css 的斷點一致）：compact = 行程面板是底部抽屜（手機、平板直向）；shortScreen = 矮螢幕（手機橫向） */
const compact = () => matchMedia('(max-width:900px) and (orientation:portrait),(max-width:760px) and (min-height:541px)').matches, shortScreen = () => matchMedia('(max-height:540px) and (orientation:landscape)').matches;   // 與 styles.css 的斷點一致
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200); }
function placeholder(spot, i, caption) {
  const pal = [['#0b2a4a', '#36c5c9'], ['#ff7a59', '#ffd29e'], ['#173f6b', '#f3e9d7']][i % 3];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pal[0]}"/><stop offset="1" stop-color="${pal[1]}"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/><text x="600" y="385" text-anchor="middle" font-family="sans-serif" font-size="64" font-weight="700" fill="#fff">${esc(spot.name)}</text><text x="600" y="450" text-anchor="middle" font-family="sans-serif" font-size="28" fill="rgba(255,255,255,.85)">${esc(caption || '還沒有授權照片，按「更多照片」看網路圖片')}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
const rectOf = bb => { const a = toLocal(bb.n, bb.w), b = toLocal(bb.s, bb.e); return { x0: a.x, z0: a.z, x1: b.x, z1: b.z, w: b.x - a.x, d: b.z - a.z }; };
const bboxOf = r => { const a = toLatLon(r.x0, r.z0), b = toLatLon(r.x1, r.z1); return { n: a.lat, w: a.lon, s: b.lat, e: b.lon }; };
const inRect = (r, x, z) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
function loadImg(url, ms = 20000) { return new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'anonymous'; const t = setTimeout(() => rej(new Error('timeout')), ms); im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); rej(new Error('load')); }; im.src = url; }); }

/* =====================================================================
 * 3. 狀態
 * ===================================================================== */
const spotById = Object.fromEntries(SPOTS.map(s => [s.id, s]));
const clone = o => JSON.parse(JSON.stringify(o));
function loadDays() {
  try { const raw = localStorage.getItem(CONFIG.STORAGE_KEY); if (raw) { const d = JSON.parse(raw);
    if (Array.isArray(d) && d.length === ITINERARY.length && d.every(x => Array.isArray(x.stops) && x.stops.every(st => spotById[st.s]))) return d; } } catch (e) {}
  return clone(ITINERARY);
}
const state = { days: loadDays(), active: -1, cursor: 0, hovered: null, base: 'vector', g3d: false, cine: false };   // active -1 = 地圖總覽
function save() { try { localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state.days)); } catch (e) {} }
const day = () => state.days[state.active];
const isOverview = () => state.active < 0;
const usedAnywhere = () => new Set(state.days.flatMap(d => d.stops.map(st => st.s)));

/* =====================================================================
 * 4. 場景：renderer、光、天空
 * ===================================================================== */
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, MOBILE ? 2 : 1.75); renderer.setPixelRatio(pixelRatio); renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; let shadowDirty = true, shadowKey = { x: 1e9, z: 1e9, r: 1 };      // 太陽不動 → 陰影只在鏡頭移動夠遠時重算（見動畫迴圈）
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.04;
const labelRenderer = new CSS2DRenderer({ element: $('#labels') }); labelRenderer.setSize(innerWidth, innerHeight);
const scene = new THREE.Scene();
const SKY = { zen: new THREE.Color(0x2567be), hor: new THREE.Color(0xc9dfee), sun: new THREE.Color(0xfff0d2) };
const FOG_N = 1400, FOG_F = 11000; scene.fog = new THREE.Fog(SKY.hor, FOG_N, FOG_F);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 1, 26000);
const SUN_DIR = new THREE.Vector3(.52, .6, .61).normalize();      // 太陽在東南方，和衛星影像裡的陰影方向接近
const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x6b6a5a, 1.45); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dc, 2.7); sun.castShadow = true; sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .04; scene.add(sun, sun.target);
const SKY_GLSL = `uniform vec3 uZen, uHor, uSun, uSunC;
  vec3 skyColor(vec3 d){ float h = max(d.y, 0.0); vec3 c = mix(uHor, uZen, pow(h, .5)); float s = max(dot(d, uSun), 0.0);
    c += uSunC * (pow(s, 1200.0) * 9.0 + pow(s, 90.0) * .32 + pow(s, 9.0) * .14); return c; }`;
const NOISE_GLSL = `float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0.0, a = .5; for(int i = 0; i < 5; i++){ s += a * ns(p); p = p * 2.03 + 11.7; a *= .5; } return s; }`;
const skyUniforms = { uZen: { value: SKY.zen }, uHor: { value: SKY.hor }, uSun: { value: SUN_DIR }, uSunC: { value: SKY.sun }, uTime: { value: 0 } };
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: skyUniforms,
  vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float uTime; varying vec3 vD; ${SKY_GLSL} ${NOISE_GLSL}
    void main(){ vec3 d = normalize(vD); vec3 c = skyColor(d);
      if(d.y > .012){ vec2 p = d.xz / (d.y + .16) * 1.25 + vec2(uTime * .0035, uTime * .0012); float n = fbm(p * 1.4), n2 = fbm(p * 3.1 + 7.0);
        float cl = smoothstep(.5, .78, n * .8 + n2 * .28) * smoothstep(.012, .2, d.y); float lit = .78 + .3 * pow(max(dot(d, uSun), 0.0), 3.0) + .12 * n2;
        c = mix(c, vec3(1.0, .985, .96) * lit, cl * .82); }
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
skyDome.scale.setScalar(20000); skyDome.renderOrder = -10; skyDome.frustumCulled = false; scene.add(skyDome);

/* ---------- 4-1 烘焙好的地理柵格（海岸距離場、高程、東港陸地遮罩、遠景高程） ---------- */
const NR = 512, GH = GEO.island.half / U;
const G_RECT = { x0: -GH, z0: -GH, x1: GH, z1: GH, w: GH * 2, d: GH * 2 }, DG_RECT = rectOf(GEO.donggang.bbox), RG_RECT = rectOf(GEO.region.bbox);
let SDF, HISL, DGM, RGH, sdfTex, dgTex, regTex;
const sampler = (get, r) => (x, z) => { const fx = clamp((x - r.x0) / r.w * (NR - 1), 0, NR - 1.001), fz = clamp((z - r.z0) / r.d * (NR - 1), 0, NR - 1.001), i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * NR + i, a = get();
  return (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - tz) + (a[k + NR] * (1 - tx) + a[k + NR + 1] * tx) * tz; };
const sdfAt = sampler(() => SDF, G_RECT), hIslAt = sampler(() => HISL, G_RECT), maskAt = sampler(() => DGM, DG_RECT), regAt = sampler(() => RGH, RG_RECT);
async function loadRasters() {
  const px = async url => { const im = await loadImg(url), cv = document.createElement('canvas'); cv.width = cv.height = NR; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0, NR, NR); return cx.getImageData(0, 0, NR, NR).data; };
  const [a, b, c] = await Promise.all([px(GEO.island.raster), px(GEO.donggang.raster), px(GEO.region.raster)]), n = NR * NR, hf = THREE.DataUtils.toHalfFloat;
  SDF = new Float32Array(n); HISL = new Float32Array(n); DGM = new Float32Array(n); RGH = new Float32Array(n);
  const s16 = new Uint16Array(n), r16 = new Uint16Array(n), d8 = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) { SDF[i] = ((a[i * 4] << 8 | a[i * 4 + 1]) - 32768) / 5 / U; HISL[i] = a[i * 4 + 2] / 2; DGM[i] = b[i * 4] / 255; RGH[i] = c[i * 4] << 8 | c[i * 4 + 1];
    // 遠景高程解析度很粗（約 140 m／格），小琉球在裡面是一團糊開的陸地，會超出精細圖塊的範圍 → 島的周圍一律當成海
    const rx = RG_RECT.x0 + (i % NR) / (NR - 1) * RG_RECT.w, rz = RG_RECT.z0 + ((i / NR) | 0) / (NR - 1) * RG_RECT.d; if (Math.abs(rx) < GH + 90 && Math.abs(rz) < GH + 90) RGH[i] = 0;
    s16[i] = hf(clamp(SDF[i], -60, 60)); r16[i] = hf(Math.min(RGH[i], 4000)); d8[i * 2] = b[i * 4]; }
  // 遠景高程在海上偶爾有零星的雜點（船、平台、資料誤差）→ 把面積很小的「孤島」清掉，不然海面會破一個洞
  { const seen = new Uint8Array(n), st = []; for (let i0 = 0; i0 < n; i0++) { if (seen[i0] || RGH[i0] <= 0) continue; const comp = [i0]; seen[i0] = 1; st.push(i0);
      while (st.length) { const k = st.pop(), x = k % NR; for (const j of [k - NR, k + NR, x > 0 ? k - 1 : -1, x < NR - 1 ? k + 1 : -1]) if (j >= 0 && j < n && !seen[j] && RGH[j] > 0) { seen[j] = 1; st.push(j); comp.push(j); } }
      if (comp.length < 60) for (const k of comp) { RGH[k] = 0; r16[k] = 0; } } }
  // 東港陸地遮罩再做一份模糊版（＝「離岸近不近」），海面 shader 用它決定哪裡讓衛星影像透出來
  { const R = 26, tmp = new Float32Array(n), pass = (src, dst, st, len) => { for (let l = 0; l < NR; l++) { let acc = 0; const o = st === 1 ? l * NR : l; for (let k = -R; k < len + R; k++) { if (k + R < len) acc += src[o + (k + R) * st]; if (k - R - 1 >= 0) acc -= src[o + (k - R - 1) * st]; if (k >= 0 && k < len) dst[o + k * st] = acc / (2 * R + 1); } } };
    const out = new Float32Array(n); pass(DGM, tmp, 1, NR); pass(tmp, out, NR, NR); for (let i = 0; i < n; i++) d8[i * 2 + 1] = clamp(out[i] * 255, 0, 255); }
  const tex = (data, type) => { const t = new THREE.DataTexture(data, NR, NR, THREE.RedFormat, type); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  sdfTex = tex(s16, THREE.HalfFloatType); regTex = tex(r16, THREE.HalfFloatType); dgTex = new THREE.DataTexture(d8, NR, NR, THREE.RGFormat, THREE.UnsignedByteType); dgTex.magFilter = dgTex.minFilter = THREE.LinearFilter; dgTex.needsUpdate = true;
}

/* ---------- 4-2 高度（場景單位）：島嶼＝海岸線＋真實高程；東港＝陸地遮罩；其餘＝遠景高程 ---------- */
let EXU = CONFIG.V_EXAG / U;     // 每公尺高度換成場景單位（含垂直誇張）
const islandY = (x, z) => { const d = sdfAt(x, z); return -.4 + .6 * sstep(-1.2, .8, d) + (d > 0 ? hIslAt(x, z) * EXU : 0); };
const regionY = (x, z) => { const r = regAt(x, z); return -.4 + .55 * sstep(.15, .9, r) + r * EXU; };
const dgY = (x, z) => { const m = sstep(.35, .65, maskAt(x, z)); return -.4 * (1 - m) + m * (Math.max(regionY(x, z), .15) + .06); };
function heightAt(x, z) { return Math.abs(x) < GH - 1 && Math.abs(z) < GH - 1 ? islandY(x, z) : inRect(DG_RECT, x, z) ? dgY(x, z) : inRect(RG_RECT, x, z) ? regionY(x, z) : -.4; }
const ground = (x, z, lift = 0) => new THREE.Vector3(x, Math.max(heightAt(x, z), 0) + lift, z);

/* ---------- 4-3 地形圖塊：每塊一張畫布貼圖（先畫內建向量地圖，衛星影像載到再換上） ---------- */
const geoPts = arr => { const o = []; for (let i = 0; i < arr.length; i += 2) o.push([arr[i] / U, arr[i + 1] / U]); return o; };
const COAST = geoPts(GEO.coast);
const IS_RECT = (() => { const m = CONFIG.ISLAND_MARGIN_M / U, xs = COAST.map(p => p[0]), zs = COAST.map(p => p[1]);
  const r = { x0: Math.max(Math.min(...xs) - m, -GH + 2), z0: Math.max(Math.min(...zs) - m, -GH + 2), x1: Math.min(Math.max(...xs) + m, GH - 2), z1: Math.min(Math.max(...zs) + m, GH - 2) }; r.w = r.x1 - r.x0; r.d = r.z1 - r.z0; return r; })();
const MAX_TEX = Math.min(renderer.capabilities.maxTextureSize, MOBILE ? 2048 : TOUCH ? 3072 : 4096);
function makePatch(name, rect, nx, nz, yFn, shadow) {
  const geo = new THREE.PlaneGeometry(rect.w, rect.d, nx, nz); geo.rotateX(-Math.PI / 2); geo.translate(rect.x0 + rect.w / 2, 0, rect.z0 + rect.d / 2);
  const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, yFn(p.getX(i), p.getZ(i))); geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff }), mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; mesh.castShadow = !!shadow; mesh.name = name; scene.add(mesh);
  const patch = { name, rect, mesh, mat, cv: null, kind: 'vector', small: null,
    setCanvas(cv, kind) { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      mat.map?.dispose(); mat.map = t; mat.needsUpdate = true; patch.cv = cv; patch.kind = kind; patch.small = null; },
    px(cv, x, z) { return [(x - rect.x0) / rect.w * cv.width, (z - rect.z0) / rect.d * cv.height]; },
    /** 取樣貼圖顏色（縮成 1024 的副本，給建築與樹木上色用）→ [r,g,b] 0–255 */
    sample(x, z) { if (!patch.small) { const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(patch.cv, 0, 0, 1024, 1024); patch.small = g.getImageData(0, 0, 1024, 1024).data; }
      const i = clamp(((x - rect.x0) / rect.w * 1024) | 0, 0, 1023), j = clamp(((z - rect.z0) / rect.d * 1024) | 0, 0, 1023), k = (j * 1024 + i) * 4; return [patch.small[k], patch.small[k + 1], patch.small[k + 2]]; } };
  return patch;
}
const P = {};      // island / donggang / region

/* ---- 內建向量地圖（離線、被擋外連時的底圖；也是衛星影像載入前的畫面） ---- */
const ROAD_STYLE = [{ w: 9, c: '#fffdf6', k: '#b9ae97' }, { w: 6, c: '#f6f1e4', k: '#c4baa4' }, { w: 4.5, c: '#e9dfc9', k: null }, { w: 2.2, c: '#d99a6c', k: null, dash: [5, 5] }];
function strokeLines(g, patch, cv, sets, mpp, style, alpha = 1) {
  g.lineCap = g.lineJoin = 'round';
  for (const pass of ['k', 'c']) for (let c = sets.length - 1; c >= 0; c--) { const st = style[c]; if (!st || !st[pass] || !sets[c].length) continue;
    g.strokeStyle = st[pass]; g.globalAlpha = alpha; g.lineWidth = Math.max(pass === 'k' ? 1.6 : .9, (st.w + (pass === 'k' ? 3.5 : 0)) / mpp); g.setLineDash(st.dash && pass === 'c' ? st.dash.map(v => v / mpp * 1.6) : []);
    g.beginPath(); for (const l of sets[c]) for (let i = 0; i < l.length; i += 2) { const [x, y] = patch.px(cv, l[i] / U, l[i + 1] / U); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
  g.globalAlpha = 1; g.setLineDash([]);
}
function fillPolys(g, patch, cv, polys, fill, off = 0) { g.fillStyle = fill; g.beginPath(); for (const pl of polys) { for (let i = off; i < pl.length; i += 2) { const [x, y] = patch.px(cv, pl[i] / U, pl[i + 1] / U); i === off ? g.moveTo(x, y) : g.lineTo(x, y); } g.closePath(); } g.fill(); }
function pixelBase(patch, n, fn) { const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n), d = im.data, r = patch.rect;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const col = fn(r.x0 + (i + .5) / n * r.w, r.z0 + (j + .5) / n * r.d), k = (j * n + i) * 4; d[k] = col[0]; d[k + 1] = col[1]; d[k + 2] = col[2]; d[k + 3] = 255; }
  g.putImageData(im, 0, 0); return c; }
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SEA_C = { deep: [16, 62, 104], mid: [30, 118, 150], shal: [84, 198, 190], sand: [226, 214, 176] };
const seaCol = d => d < 1.2 ? mix3(SEA_C.sand, SEA_C.shal, d / 1.2) : d < 9 ? mix3(SEA_C.shal, SEA_C.mid, (d - 1.2) / 7.8) : mix3(SEA_C.mid, SEA_C.deep, sstep(9, 30, d));
function paintIsland() {
  const p = P.island, S = MOBILE ? 1536 : 2048, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'), mpp = p.rect.w * U / S;
  const base = pixelBase(p, 512, (x, z) => { const d = sdfAt(x, z); if (d < 0) return seaCol(-d);
    const h = hIslAt(x, z), sh = clamp(1 + (hIslAt(x - 2, z - 2) - hIslAt(x + 2, z + 2)) * .035, .72, 1.25), n = hash(Math.floor(x * 1.3), Math.floor(z * 1.3)) * 10 - 5;
    const c = d < .8 ? mix3([222, 210, 176], [150, 168, 112], d / .8) : mix3([134, 164, 104], [98, 140, 84], sstep(4, 60, h)); return [c[0] * sh + n, c[1] * sh + n, c[2] * sh + n]; });
  g.imageSmoothingQuality = 'high'; g.drawImage(base, 0, 0, S, S);
  fillPolys(g, p, cv, GEO.green, 'rgba(60,112,62,.62)'); fillPolys(g, p, cv, GEO.sand, 'rgba(236,224,186,.9)'); fillPolys(g, p, cv, GEO.water, 'rgba(70,160,180,.85)');
  strokeLines(g, p, cv, GEO.roads, mpp, ROAD_STYLE); fillPolys(g, p, cv, GEO.buildings, '#e7e1d3', 1); g.strokeStyle = 'rgba(120,110,95,.5)'; g.lineWidth = 1; g.stroke(); return cv;
}
function paintDonggang() {
  const p = P.donggang, S = MOBILE ? 1024 : 2048, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'), mpp = p.rect.w * U / S;
  const base = pixelBase(p, 512, (x, z) => { const m = sstep(.3, .7, maskAt(x, z)), n = hash(Math.floor(x), Math.floor(z)) * 8 - 4; const c = mix3(SEA_C.mid, [206, 204, 186], m); return [c[0] + n, c[1] + n, c[2] + n]; });
  g.imageSmoothingQuality = 'high'; g.drawImage(base, 0, 0, S, S); fillPolys(g, p, cv, GEO.dgGreen, 'rgba(110,150,96,.7)');
  strokeLines(g, p, cv, GEO.dgRoads, mpp, ROAD_STYLE); return cv;
}
function paintRegion() {
  const p = P.region; return pixelBase(p, 1024, (x, z) => { const h = regAt(x, z); if (h < .8) return mix3(SEA_C.deep, SEA_C.mid, sstep(0, .8, h) * .5);
    const sh = clamp(1 + (regAt(x - 14, z - 14) - regAt(x + 14, z + 14)) * .0016, .55, 1.4), c = h < 60 ? mix3([170, 178, 140], [118, 152, 98], h / 60) : mix3([92, 132, 84], [112, 110, 96], sstep(400, 2600, h)); return [c[0] * sh, c[1] * sh, c[2] * sh]; });
}
/** 衛星影像上再疊一層很淡的道路線（像地圖 App 的「混合」檢視），讓路網看得清楚 */
function overlayRoads(patch, cv) { const g = cv.getContext('2d'), mpp = patch.rect.w * U / cv.width;
  if (patch === P.island) strokeLines(g, patch, cv, GEO.roads.slice(0, 2), mpp, [{ w: 4.2, c: '#ffffff' }, { w: 2.4, c: '#ffffff' }], .32);
  else if (patch === P.donggang) strokeLines(g, patch, cv, GEO.dgRoads.slice(0, 1), mpp, [{ w: 6, c: '#ffffff' }], .26); }

/* ---------- 4-4 海洋 ---------- */
const waterMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false,
  uniforms: { ...skyUniforms, uSdf: { value: null }, uDg: { value: null }, uReg: { value: null }, uFogC: { value: SKY.hor }, uFog: { value: new THREE.Vector2(FOG_N, FOG_F) },
    uG: { value: new THREE.Vector4(G_RECT.x0, G_RECT.z0, G_RECT.w, G_RECT.d) }, uIs: { value: new THREE.Vector4(IS_RECT.x0, IS_RECT.z0, IS_RECT.x1, IS_RECT.z1) },
    uDgR: { value: new THREE.Vector4(DG_RECT.x0, DG_RECT.z0, DG_RECT.x1, DG_RECT.z1) }, uRgR: { value: new THREE.Vector4(RG_RECT.x0, RG_RECT.z0, RG_RECT.w, RG_RECT.d) },
    uDeep: { value: new THREE.Color(0x0a3560) }, uMid: { value: new THREE.Color(0x136a92) }, uShal: { value: new THREE.Color(0x44cfc4) }, uPx: { value: .001 }, uClear: { value: 1 } },
  vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform float uTime, uPx, uClear; uniform sampler2D uSdf, uDg, uReg; uniform vec3 uFogC, uDeep, uMid, uShal; uniform vec2 uFog; uniform vec4 uG, uIs, uDgR, uRgR; varying vec3 vW;
    ${SKY_GLSL} ${NOISE_GLSL}
    vec2 tuv(vec2 f){ return (f * 511.0 + .5) / 512.0; }
    // 六道方向不同的波：回傳水面斜率。先用雜訊把座標扭一下（不然幾道正弦波疊起來會變成規則的格子），
    // 再用「陣風斑塊」讓各處浪高不同；波長小於幾個像素的波淡掉避免閃爍與摩爾紋
    vec2 swell(vec2 p, float t, float sc, float ang, float lod){ float c = cos(ang), s = sin(ang); vec2 q = vec2(c * p.x + s * p.y, (-s * p.x + c * p.y) * .42) / sc + vec2(t * .9 / sc, 0.0);
      float e = .28, n = ns(q); vec2 d = vec2(ns(q + vec2(e, 0.0)) - n, (ns(q + vec2(0.0, e)) - n) * .42) / e; return vec2(c * d.x - s * d.y, s * d.x + c * d.y) * (1.0 - smoothstep(sc * .22, sc * .7, lod)); }
    vec2 waves(vec2 p, float t, float lod){ vec2 g = vec2(0.0);
      g += swell(p, t, 7.5, .35, lod) * .16 * (1.0 - .65 * smoothstep(.25, 1.3, lod)) + swell(p, t * 1.3, 3.4, -1.15, lod) * .13 + swell(p, t * 1.7, 1.5, 2.3, lod) * .10;
      vec2 wp = p + (vec2(ns(p * .11 - t * .03), ns(p * .11 + vec2(3.7, 9.2) + t * .03)) - .5) * 2.2;
      #define W(dx, dz, len, spd, amp) { vec2 d = normalize(vec2(dx, dz)); float k = 6.2832 / len; g += d * amp * cos(dot(d, wp) * k + t * spd) * (1.0 - smoothstep(len * .1, len * .3, lod)); }
      W(-.9, -.3, 2.3, 1.7, .050) W(.2, 1.0, 1.21, 2.4, .050) W(-.6, .8, .63, 3.2, .042)
      return g * (.5 + 1.0 * ns(p * .0125 + vec2(t * .02, -t * .016))); }
    void main(){
      vec3 V = cameraPosition - vW; float dist = length(V); V /= dist; float lod = dist * uPx / max(sqrt(max(V.y, 0.0)), .3);   // 視線越貼近海面，一個像素蓋到的海面越長
      vec2 gr = waves(vW.xz, uTime, lod);
      if(lod < .5){ vec2 q = vW.xz * 2.6 + vec2(uTime * .35, -uTime * .28); float e = .35, n0 = ns(q); gr += vec2(ns(q + vec2(e, 0.0)) - n0, ns(q + vec2(0.0, e)) - n0) * .16 * (1.0 - smoothstep(.2, .5, lod)); }
      vec3 N = normalize(vec3(-gr.x, 1.0, -gr.y));
      // 離岸距離（只有小琉球周圍有距離場）
      vec2 fi = (vW.xz - uG.xy) / uG.zw; float sea = 60.0; if(fi.x > 0.0 && fi.y > 0.0 && fi.x < 1.0 && fi.y < 1.0) sea = -texture2D(uSdf, tuv(fi)).r;
      float shallow = 1.0 - smoothstep(0.0, 24.0, sea);
      vec3 body = mix(uDeep, uMid, smoothstep(0.0, .7, shallow)); body = mix(body, uShal, smoothstep(.62, 1.0, shallow));
      body *= .86 + .28 * ns(vW.xz * .0037 + vec2(uTime * .004, 0.0)) * ns(vW.xz * .0011 + 5.0) * 2.0;
      body = max(body + vec3(.02, .07, .06) * clamp((gr.x * .8 + gr.y * .6) * 2.0, -.35, 1.0), vec3(0.0));                       // 波峰透光
      float fr = .02 + .98 * pow(1.0 - max(dot(N, V), 0.0), 5.0); vec3 R = reflect(-V, N); R.y = abs(R.y);
      vec3 col = mix(body, skyColor(R), fr * .9);
      float sd = max(dot(R, uSun), 0.0), spark = pow(sd, 420.0) * 7.0 * (1.0 - smoothstep(.25, 1.6, lod)) + pow(sd, 48.0) * mix(.26, .09, smoothstep(.4, 3.0, lod)); col += uSunC * spark;
      // 岸邊浪花：貼著海岸的白沫＋一道道往岸上推的浪
      float foam = 0.0;
      if(sea < 9.0 && sea > -.2){ float n1 = ns(vW.xz * 1.9 + uTime * .12), n2 = ns(vW.xz * .32 - uTime * .05);
        foam = (1.0 - smoothstep(.1, 1.5, sea + (n1 - .5) * 1.5 + sin(uTime * .9 + n2 * 9.0) * .35)) * (.55 + .45 * n1);
        float ln = sin(sea * 2.4 - uTime * 1.25 + n2 * 7.0); foam += smoothstep(.78, 1.0, ln) * (1.0 - smoothstep(1.2, 8.0, sea)) * smoothstep(.25, .6, n1) * .7; foam = clamp(foam, 0.0, 1.0); }
      col = mix(col, vec3(1.0), foam * .9);
      // 透明度：遠景靠高程判斷陸地；小琉球與東港的影像範圍內，淺水讓底下的衛星影像（珊瑚礁、港灣）透出來
      vec2 fr2 = (vW.xz - uRgR.xy) / uRgR.zw; float land = 0.0; if(fr2.x > 0.0 && fr2.y > 0.0 && fr2.x < 1.0 && fr2.y < 1.0) land = smoothstep(.15, .8, texture2D(uReg, tuv(fr2)).r);
      float a = .95 * (1.0 - land);
      float exI = min(min(vW.x - uIs.x, uIs.z - vW.x), min(vW.z - uIs.y, uIs.w - vW.z));
      if(exI > 0.0){ float aI = mix(.1, .95, smoothstep(1.2, 21.0, sea)) * smoothstep(-.6, .5, sea); aI = max(aI, foam * .9); a = mix(a, aI, smoothstep(0.0, 20.0, exI) * uClear); }
      float exD = min(min(vW.x - uDgR.x, uDgR.z - vW.x), min(vW.z - uDgR.y, uDgR.w - vW.z));
      if(exD > 0.0){ vec2 mb = texture2D(uDg, tuv((vW.xz - uDgR.xy) / (uDgR.zw - uDgR.xy))).rg; float aD = mix(.95, .34 + fr * .4, smoothstep(.04, .3, mb.g)) * (1.0 - smoothstep(.3, .62, mb.r)); a = mix(a, aD, smoothstep(0.0, 26.0, exD) * uClear); }
      a = max(a, min(spark, 1.0) * step(.02, a));
      float f = smoothstep(uFog.x, uFog.y, dist); col = max(mix(col, uFogC, f * .9), vec3(0.0));
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
const water = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), waterMat); water.rotation.x = -Math.PI / 2; water.renderOrder = 2; water.frustumCulled = false; scene.add(water);

/* ---------- 4-5 建築（OSM 輪廓擠出；屋頂直接貼衛星影像）、樹木（依影像綠色程度撒點） ---------- */
let buildingMesh = null, treeMesh = null, treeFull = 0, treeLod = 1;
function buildBuildings() {
  const pos = [], uv = [], col = [], nor = [], idx = [], aw = [], r = IS_RECT, FH = 3.3 * EXU; let n = 0;
  const push = (x, y, z, c, nx, ny, nz, wu = 0, wv = 0, wall = 0) => { aw.push(wu, wv, wall); pos.push(x, y, z); uv.push((x - r.x0) / r.w, 1 - (z - r.z0) / r.d); col.push(c, c, c); nor.push(nx, ny, nz); return n++; };
  const own = SPOTS.filter(s => !s.mainland && s.raw).map(s => s.raw), inPoly = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
  GEO.buildings.forEach((b, bi) => { const pts = []; for (let i = 1; i < b.length; i += 2) pts.push(new THREE.Vector2(b[i] / U, b[i + 1] / U)); if (pts.length < 3) return;
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    if (own.some(o => (o.x - cx) ** 2 + (o.z - cz) ** 2 < 2.6 || inPoly(pts, o.x, o.z))) return;          // 這一棟就是景點本身（廟、旅宿…）→ 交給雕刻模型
    let lo = 1e9, hi = -1e9; for (const p of pts) { const y = heightAt(p.x, p.y); lo = Math.min(lo, y); hi = Math.max(hi, y); } if (lo < .05) return;
    const floors = b[0] || 1 + Math.floor(hash(bi, 3) * 2.6), top = hi + floors * FH, base = lo - .3, vb = floors - (top - base) / FH;
    let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length]; area += a.x * c.y - c.x * a.y; } const sgn = area > 0 ? 1 : -1;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length], dx = c.x - a.x, dz = c.y - a.y, L = Math.hypot(dx, dz) || 1, nx = dz / L * sgn, nz = -dx / L * sgn;
      const bays = Math.max(1, Math.round(L / .36)), wl = L > .3 ? 1 + hash(bi, i) * .4 : 2;      // 每 3.6 m 一個開間；太窄的牆面不開窗
      const v0 = push(a.x, base, a.y, .7, nx, 0, nz, 0, vb, wl), v1 = push(c.x, base, c.y, .7, nx, 0, nz, bays, vb, wl), v2 = push(c.x, top, c.y, 1.12, nx, 0, nz, bays, floors, wl), v3 = push(a.x, top, a.y, 1.12, nx, 0, nz, 0, floors, wl);
      sgn > 0 ? idx.push(v0, v2, v1, v0, v3, v2) : idx.push(v0, v1, v2, v0, v2, v3); }
    const s0 = n; for (const p of pts) push(p.x, top, p.y, 1.04, 0, 1, 0);
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) { const [a, c, d] = f.map(k => pts[k]), up = (c.x - a.x) * (d.y - a.y) - (c.y - a.y) * (d.x - a.x) < 0; up ? idx.push(s0 + f[0], s0 + f[1], s0 + f[2]) : idx.push(s0 + f[0], s0 + f[2], s0 + f[1]); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aW', new THREE.Float32BufferAttribute(aw, 3)); g.setIndex(idx);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  // 屋頂用衛星影像；牆面改成偏暖的灰白粉刷＋一格一格的窗戶（遠看時窗戶淡掉，避免閃爍）
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aW; varying vec3 vWl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWl = aW;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWl;').replace('#include <map_fragment>', `#include <map_fragment>
      if(vWl.z > .5){ vec3 base = diffuseColor.rgb; float l = dot(base, vec3(.3, .5, .2));
        diffuseColor.rgb = mix(base, mix(vec3(.80, .77, .72), vec3(.93, .91, .87), smoothstep(.2, .7, l)), .62);
        if(vWl.z < 1.5){ vec2 c = fract(vWl.xy); float fw = max(fwidth(vWl.x), fwidth(vWl.y));
          float win = smoothstep(.2, .2 + fw, c.x) * (1.0 - smoothstep(.8 - fw, .8, c.x)) * smoothstep(.28, .28 + fw, c.y) * (1.0 - smoothstep(.78 - fw, .78, c.y));
          float lit = step(.82, fract(sin(dot(floor(vWl.xy) + fract(vWl.z) * 57.0, vec2(12.99, 78.23))) * 43758.5));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.13, .19, .27), vec3(.36, .46, .55), lit), win * (1.0 - smoothstep(.22, .5, fw)) * .85);
          diffuseColor.rgb *= 1.0 - .1 * smoothstep(.93, 1.0, c.y) * (1.0 - smoothstep(.22, .5, fw)); } }`); };
  buildingMesh = new THREE.Mesh(g, mat); buildingMesh.castShadow = buildingMesh.receiveShadow = true; scene.add(buildingMesh);
}
const TREE_MAX = MOBILE ? 5000 : 14000;      // 每棵 80 個三角形 → 桌面約 110 萬面，內顯也跑得動
function buildTrees() {
  // 樹冠：稍微壓扁、表面有起伏的球；法線用球面方向（平滑著色），底部加深，像一團團的樹叢而不是多面體
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, nrm = g.attributes.normal, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); nrm.setXYZ(i, v.x, v.y * .9 + .25, v.z);
    const k = 1 + .2 * Math.sin(v.x * 5.1 + v.y * 3.3) * Math.cos(v.z * 4.7 - v.y * 2.1) + .1 * Math.sin(v.x * 11 + v.z * 9 + v.y * 7);
    p.setXYZ(i, v.x * k, v.y * k * .82, v.z * k); const sh = (.46 + .66 * clamp(v.y * .55 + .5, 0, 1)) * (.9 + .2 * Math.sin(v.x * 17 + v.y * 13) * Math.sin(v.z * 15 - v.y * 9)); c.set([sh, sh, sh], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  treeMesh = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), TREE_MAX); treeMesh.castShadow = !MOBILE; treeMesh.receiveShadow = false; treeMesh.frustumCulled = false; scene.add(treeMesh);
}
/** 依底圖顏色決定哪裡長樹：衛星影像綠的地方就立起樹冠，顏色也取自影像，所以看起來是影像「長」出立體感 */
function scatterTrees() {
  const occ = document.createElement('canvas'); occ.width = occ.height = 1024; const og = occ.getContext('2d', { willReadFrequently: true }), isl = P.island; og.fillStyle = '#000'; og.fillRect(0, 0, 1024, 1024);
  strokeLines(og, isl, occ, GEO.roads, isl.rect.w * U / 1024, [{ w: 16, c: '#fff' }, { w: 13, c: '#fff' }, { w: 10, c: '#fff' }, { w: 5, c: '#fff' }]); fillPolys(og, isl, occ, GEO.buildings, '#fff', 1); og.lineWidth = 5; og.strokeStyle = '#fff'; og.stroke();
  const od = og.getImageData(0, 0, 1024, 1024).data, r = isl.rect, m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color(), sat = isl.kind !== 'vector'; let n = 0;
  const list = [], step = MOBILE ? 2.1 : 1.15, keep = SPOTS.filter(s => !s.mainland && s.pos).flatMap(s => [s.pos, s.raw]);
  for (let z = r.z0; z < r.z1 && n < TREE_MAX; z += step) for (let x = r.x0; x < r.x1 && n < TREE_MAX; x += step) {
    const jx = x + (hash(x, z) - .5) * step, jz = z + (hash(z, x) - .5) * step; if (sdfAt(jx, jz) < 1.2) continue;
    const i = clamp(((jx - r.x0) / r.w * 1024) | 0, 0, 1023), j = clamp(((jz - r.z0) / r.d * 1024) | 0, 0, 1023); if (od[(j * 1024 + i) * 4] > 60) continue;
    const [cr, cg, cb] = isl.sample(jx, jz), veg = (cg - Math.max(cr, cb)) / Math.max(cg, 1), lum = (cr + cg + cb) / 3;
    if (sat ? (veg < .06 || lum > 150 || lum < 22) : (veg < .2 || hash(jx * 3.1, jz * 2.7) < .35)) continue;
    if (keep.some(k => (k.x - jx) ** 2 + (k.z - jz) ** 2 < 6)) continue;      // 景點周圍留空，樹才不會把地標擋住
    const s = (.3 + hash(jx, jz * 1.7) * .3) * (sat ? clamp(.75 + veg * 2, .8, 1.25) : 1) * (MOBILE ? 1.5 : 1); ps.set(jx, heightAt(jx, jz) + s * .5, jz); sc.set(s, s * (1.05 + hash(jz, jx) * .5), s); q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, hash(jx, jz) * 6.28);
    list.push([m.compose(ps, q, sc).clone(), 0]); col.setRGB(cr / 255, cg / 255, cb / 255, THREE.SRGBColorSpace).multiplyScalar(1.75).lerp(new THREE.Color(0x4f8a3e), sat ? .3 : .5).multiplyScalar(.9 + hash(jx * 1.3, jz) * .3); list[n][1] = col.clone(); n++; }
  for (let i = list.length - 1; i > 0; i--) { const j = (hash(i, 7.7) * (i + 1)) | 0; [list[i], list[j]] = [list[j], list[i]]; }
  list.forEach(([mm, cc], i) => { treeMesh.setMatrixAt(i, mm); treeMesh.setColorAt(i, cc); }); treeFull = n;
  shadowDirty = true; treeMesh.count = Math.round(n * treeLod); treeMesh.instanceMatrix.needsUpdate = true; if (treeMesh.instanceColor) treeMesh.instanceColor.needsUpdate = true;
}
function onIslandTexture() { if (buildingMesh) { buildingMesh.material.map = P.island.mat.map; buildingMesh.material.needsUpdate = true; } if (treeMesh) scatterTrees(); }

/* ---------- 4-6 衛星影像：圖磚直接畫進目標畫布（不產生超大中間畫布，iPad 才不會爆） ---------- */
const lon2tx = (lon, z) => (lon + 180) / 360 * 2 ** z;
const lat2ty = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };
const LS_KEY = 'xlq3d-gkey', LS_G3D = 'xlq3d-g3d';
const getKey = () => { try { return localStorage.getItem(LS_KEY) || ''; } catch (e) { return ''; } };
const status = t => { const s = $('#mapStatus'); if (s) s.textContent = t; };
async function mosaic(tile, z, bb, maxPx, onTile) {
  const fx0 = lon2tx(bb.w, z), fx1 = lon2tx(bb.e, z), fy0 = lat2ty(bb.n, z), fy1 = lat2ty(bb.s, z), sc = Math.min(1, maxPx / Math.max((fx1 - fx0) * 256, (fy1 - fy0) * 256));
  const cv = document.createElement('canvas'); cv.width = Math.round((fx1 - fx0) * 256 * sc); cv.height = Math.round((fy1 - fy0) * 256 * sc); const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
  const jobs = []; for (let y = Math.floor(fy0); y <= Math.floor(fy1); y++) for (let x = Math.floor(fx0); x <= Math.floor(fx1); x++) jobs.push([x, y]);
  let fail = 0, done = 0, next = 0; const T = 256 * sc;
  const worker = async () => { while (next < jobs.length) { const [x, y] = jobs[next++];
    try { const im = await loadImg(tile(z, x, y)); g.drawImage(im, Math.floor((x - fx0) * T), Math.floor((y - fy0) * T), Math.ceil(T) + 1, Math.ceil(T) + 1); } catch (e) { fail++; }
    onTile && onTile(++done, jobs.length); if (fail > 6 && fail > done * .5) throw new Error('圖磚載入失敗'); } };
  await Promise.all(Array.from({ length: 10 }, worker)); if (fail > jobs.length * .15) throw new Error(`圖磚載入失敗 ${fail}/${jobs.length}`); return cv;
}
async function googleSession() { const key = getKey();
  const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapType: 'satellite', language: 'zh-TW', region: 'TW' }) });
  if (!r.ok) { let t = ''; try { t = (await r.json()).error?.message || ''; } catch (e) {} throw new Error(`Google 拒絕建立工作階段（${r.status}）${t ? '：' + t : ''}`); }
  return (await r.json()).session; }
let imageryAttr = '';
async function loadImagery() {
  let tile = (z, x, y) => CONFIG.SAT_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), name = 'esri'; imageryAttr = CONFIG.SAT_ATTR;
  if (getKey()) { try { const s = await googleSession(), k = encodeURIComponent(getKey()); tile = (z, x, y) => `${CONFIG.GOOGLE_2D}/${z}/${x}/${y}?session=${s}&key=${k}`; name = 'google'; imageryAttr = '影像 © Google'; }
    catch (e) { toast('Google 金鑰無法使用，改用 Esri 衛星影像（' + e.message + '）'); } }
  const plan = [[P.island, CONFIG.ISLAND_Z[0]], [P.region, CONFIG.REGION_Z[0]], [P.donggang, CONFIG.DONGGANG_Z[0]]];
  if (!MOBILE) plan.push([P.donggang, CONFIG.DONGGANG_Z[1]], [P.island, CONFIG.ISLAND_Z[1]], [P.region, CONFIG.REGION_Z[1]]);
  let ok = 0;
  for (const [patch, z] of plan) {
    try { const cv = await mosaic(tile, z, bboxOf(patch.rect), MAX_TEX, (d, n) => status(`載入衛星影像 ${d}/${n}`)); overlayRoads(patch, cv); patch.setCanvas(cv, name); ok++;
      if (patch === P.island) { state.base = name; onIslandTexture(); document.body.classList.add('sat'); updateAttr(); } }
    catch (e) { if (!ok) { status(''); return false; } }
  }
  status(''); return ok > 0;
}

/* =====================================================================
 * 5. 道路網與路徑（真實 OSM 道路；Dijkstra＋binary heap）
 * ===================================================================== */
const RG = { x: [], z: [], adj: [], comp: [], land: [] };     // land: 0 = 小琉球、1 = 本島
function buildGraph() {
  const key = new Map(), COST = [1, 1.18, 1.7];
  const node = (x, z, land, k) => { if (k != null && key.has(k)) return key.get(k); const i = RG.x.length; RG.x.push(x); RG.z.push(z); RG.adj.push([]); RG.land.push(land); if (k != null) key.set(k, i); return i; };
  const edge = (a, b, c) => { const len = Math.hypot(RG.x[a] - RG.x[b], RG.z[a] - RG.z[b]); RG.adj[a].push([b, len * COST[c], len]); RG.adj[b].push([a, len * COST[c], len]); };
  [[GEO.roads, 0], [GEO.dgRoads, 1]].forEach(([sets, land]) => { for (let c = 0; c < 3; c++) for (const l of sets[c]) { let prev = node(l[0] / U, l[1] / U, land, land + ':' + l[0] + ',' + l[1]);
    for (let i = 2; i < l.length; i += 2) { const cur = node(l[i] / U, l[i + 1] / U, land, land + ':' + l[i] + ',' + l[i + 1]), ax = RG.x[prev], az = RG.z[prev], L = Math.hypot(RG.x[cur] - ax, RG.z[cur] - az), n = Math.ceil(L / 1.5);
      let p = prev; for (let k = 1; k < n; k++) { const q = node(ax + (RG.x[cur] - ax) * k / n, az + (RG.z[cur] - az) * k / n, land); edge(p, q, c); p = q; } edge(p, cur, c); prev = cur; } } });
  // 只留每塊陸地上最大的連通路網（零星的斷頭路不拿來接景點）
  const comp = RG.comp = new Int32Array(RG.x.length).fill(-1), size = []; let nc = 0;
  for (let s = 0; s < comp.length; s++) { if (comp[s] >= 0) continue; const st = [s]; comp[s] = nc; let cnt = 0; while (st.length) { const u = st.pop(); cnt++; for (const [v] of RG.adj[u]) if (comp[v] < 0) { comp[v] = nc; st.push(v); } } size.push(cnt); nc++; }
  RG.main = [0, 1].map(land => { let best = -1, bs = 0; for (let i = 0; i < comp.length; i++) if (RG.land[i] === land && size[comp[i]] > bs) { bs = size[comp[i]]; best = comp[i]; } return best; });
}
function nearestNode(x, z, land) { let best = -1, bd = Infinity; const c = RG.main[land]; for (let i = 0; i < RG.x.length; i++) { if (RG.comp[i] !== c) continue; const d = (RG.x[i] - x) ** 2 + (RG.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } } return best; }
const pathCache = new Map();
function shortest(src, dst) {
  const k = src + '-' + dst; if (pathCache.has(k)) return pathCache.get(k);
  const n = RG.x.length, dist = new Float64Array(n).fill(Infinity), len = new Float64Array(n), prev = new Int32Array(n).fill(-1), heap = [[0, src]]; dist[src] = 0;
  const up = i => { while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const down = i => { for (;;) { let m = i; const l = i * 2 + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } };
  while (heap.length) { const [d, u] = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; down(0); } if (d > dist[u]) continue; if (u === dst) break;
    for (const [v, w, l] of RG.adj[u]) { const nd = d + w; if (nd < dist[v]) { dist[v] = nd; len[v] = len[u] + l; prev[v] = u; heap.push([nd, v]); up(heap.length - 1); } } }
  const path = []; for (let v = dst; v !== -1; v = prev[v]) path.push(v); path.reverse(); const r = { len: len[dst], path, ok: path[0] === src }; pathCache.set(k, r); return r;
}
const FERRY = geoPts(GEO.ferry);                         // 東港 → 白沙尾
function placeSpots() {
  for (const s of SPOTS) { const p = toLocal(s.lat, s.lon), land = s.mainland ? 1 : 0, f = land ? maskAt : sdfAt, goal = land ? .8 : 1.6; let x = p.x, z = p.z;
    s.raw = new THREE.Vector3(p.x, 0, p.z); s.land = land;
    for (let k = 0; k < 160 && f(x, z) < goal; k++) { const gx = f(x + 1, z) - f(x - 1, z), gz = f(x, z + 1) - f(x, z - 1), l = Math.hypot(gx, gz); if (l < 1e-5) break; x += gx / l * .5; z += gz / l * .5; }
    s.node = nearestNode(x, z, land); if (f(x, z) < goal * .6) { x = RG.x[s.node]; z = RG.z[s.node]; }          // 還在水裡（例如海上教堂）→ 標記放到最近的路邊
    s.pos = new THREE.Vector3(x, Math.max(heightAt(x, z), .1), z);
    const gx = f(x + 2, z) - f(x - 2, z), gz = f(x, z + 2) - f(x, z - 2); s.rot = land ? 0 : Math.atan2(-gx, -gz);                 // 島上地標正面朝海
    if (s.water && s.raw.distanceTo(s.pos) > 1) s.rot = Math.atan2(s.pos.z - s.raw.z, -(s.pos.x - s.raw.x));                    // 海上的模型：-x 方向朝岸（教堂的長堤）
  }
}
const LIFT = .14;
function landPath(a, b) { if (a.id === b.id) return { pts: [], km: 0 };
  const r = shortest(a.node, b.node), pts = [[a.pos.x, a.pos.z]]; for (const i of r.path) pts.push([RG.x[i], RG.z[i]]); pts.push([b.pos.x, b.pos.z]);
  const na = r.path[0], nb = r.path[r.path.length - 1]; return { pts, km: (Math.hypot(a.pos.x - RG.x[na], a.pos.z - RG.z[na]) + r.len + Math.hypot(b.pos.x - RG.x[nb], b.pos.z - RG.z[nb])) * U / 1000 }; }
/** 兩個景點之間的路線：島內／本島走真實道路，跨海自動接「到碼頭 → 交通船航線 → 上岸」 */
function segment(aId, bId) {
  const a = spotById[aId], b = spotById[bId]; if (aId === bId) return null; const pier = spotById.pier, port = spotById.port, parts = []; let km = 0, mkm = 0, ferry = false;
  const road = (p, q) => { const r = landPath(p, q); if (r.pts.length > 1) parts.push({ kind: 0, pts: r.pts }); if (p.land) mkm += r.km; else km += r.km; };
  if (a.land === b.land) road(a, b);
  else { const [from, to, line] = a.land ? [pier, port, FERRY] : [port, pier, [...FERRY].reverse()]; road(a, from); parts.push({ kind: 1, pts: [[from.pos.x, from.pos.z], ...line, [to.pos.x, to.pos.z]] }); ferry = true; road(to, b); }
  return parts.length ? { parts, km, mkm, ferry } : null; }
const segCost = (a, b) => { const s = segment(a, b); return s ? s.km + s.mkm + (s.ferry ? 15 : 0) : 0; };
function dayStats(d) { let km = 0, mkm = 0, f = 0; for (let i = 0; i < d.stops.length - 1; i++) { const s = segment(d.stops[i].s, d.stops[i + 1].s); if (s) { km += s.km; mkm += s.mkm; if (s.ferry) f++; } } return { km, mkm, f }; }

/* =====================================================================
 * 6. 路線：貼地的緞帶（螢幕上固定寬度，像導航 App 的路線），箭頭往前進方向流動
 * ===================================================================== */
const routeGroup = new THREE.Group(); scene.add(routeGroup);
const routeU = { uTime: { value: 0 }, uPx: { value: .001 }, uPeriod: { value: 8 }, uBlend: { value: 0 }, uHalf: { value: 5 }, uMinW: { value: .2 } };
const routeMats = DAY_COLORS.map((c, i) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
  uniforms: { ...routeU, uColor: { value: new THREE.Color(c) }, uOff: { value: 0 }, uLane: { value: i } },
  vertexShader: `attribute vec3 aSide; attribute float aAlong, aKind; uniform float uPx, uHalf, uOff, uMinW; varying float vU, vAlong, vKind;
    void main(){ vec4 mv0 = modelViewMatrix * vec4(position, 1.0); float hw = clamp(uHalf * -mv0.z * uPx, uMinW, 60.0);
      vec3 p = position + vec3(aSide.x, 0.0, aSide.z) * hw * (aSide.y + uOff); vU = aSide.y; vAlong = aAlong; vKind = aKind;
      vec4 mv = modelViewMatrix * vec4(p, 1.0); mv.xyz *= .9955;            // 往鏡頭拉近一點點：不會被地形起伏吃掉，也不用浮在半空
      gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform float uTime, uPeriod, uBlend; uniform vec3 uColor; varying float vU, vAlong, vKind;
    // 方向箭頭：細細的 V 形，尖端指向前進方向，沿路慢慢往前流動
    float chev(float per){ float f = fract(vAlong / per - uTime * .2), au = abs(vU) / .56, d = abs(f - .5 + au * .17); return (1.0 - smoothstep(.04, .07, d)) * (1.0 - smoothstep(.82, 1.0, au)); }
    void main(){ float au = abs(vU), aa = fwidth(vU) * 1.4; float edge = 1.0 - smoothstep(1.0 - aa, 1.0, au);
      vec3 col = mix(uColor, uColor * .38, smoothstep(.66 - aa, .66, au));           // 深色描邊
      col = mix(col, vec3(1.0), (1.0 - smoothstep(.5, .56, au)) * .12);
      float alpha = edge;
      if(vKind > .5){ float d = fract(vAlong / (uPeriod * .55) - uTime * .25); alpha *= smoothstep(.0, .06, d) * (1.0 - smoothstep(.5, .56, d)); col = mix(col, vec3(1.0), .35); }
      else { float c = mix(chev(uPeriod), chev(uPeriod * 2.0), uBlend); col = mix(col, vec3(1.0, .99, .95), c * .82); }
      gl_FragColor = vec4(col, alpha * .97);
      #include <colorspace_fragment>
    }` }));
function ribbon(parts) {
  const P3 = [], kind = [];
  for (const part of parts) { const src = part.pts, step = part.kind ? 12 : .7;
    for (let i = 0; i < src.length; i++) { const [x, z] = src[i]; if (i) { const [px, pz] = src[i - 1], L = Math.hypot(x - px, z - pz), n = Math.ceil(L / step); for (let k = 1; k < n; k++) { const t = k / n, qx = px + (x - px) * t, qz = pz + (z - pz) * t; P3.push(part.kind ? new THREE.Vector3(qx, .22, qz) : ground(qx, qz, LIFT)); kind.push(part.kind); } }
      const v = part.kind && i > 0 && i < src.length - 1 ? new THREE.Vector3(x, .22, z) : ground(x, z, LIFT); if (!P3.length || P3[P3.length - 1].distanceToSquared(v) > .01) { P3.push(v); kind.push(part.kind); } } }
  const n = P3.length; if (n < 2) return null;
  const pos = new Float32Array(n * 6), side = new Float32Array(n * 6), along = new Float32Array(n * 2), kd = new Float32Array(n * 2), idx = []; let acc = 0;
  for (let i = 0; i < n; i++) { const a = P3[Math.max(i - 1, 0)], b = P3[Math.min(i + 1, n - 1)], c = P3[i]; if (i) acc += Math.hypot(c.x - P3[i - 1].x, c.z - P3[i - 1].z);
    let t1x = c.x - a.x, t1z = c.z - a.z, t2x = b.x - c.x, t2z = b.z - c.z; const l1 = Math.hypot(t1x, t1z) || 1, l2 = Math.hypot(t2x, t2z) || 1; t1x /= l1; t1z /= l1; t2x /= l2; t2z /= l2; if (i === 0) { t1x = t2x; t1z = t2z; } if (i === n - 1) { t2x = t1x; t2z = t1z; }
    let tx = t1x + t2x, tz = t1z + t2z; const tl = Math.hypot(tx, tz); if (tl < 1e-4) { tx = t1x; tz = t1z; } else { tx /= tl; tz /= tl; } const miter = 1 / Math.max(tx * t1x + tz * t1z, .55), sx = tz * miter, sz = -tx * miter;
    for (let s = 0; s < 2; s++) { const k = i * 2 + s; pos.set([c.x, c.y, c.z], k * 3); side.set([sx, s ? 1 : -1, sz], k * 3); along[k] = acc; kd[k] = kind[i]; }
    if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSide', new THREE.BufferAttribute(side, 3)); g.setAttribute('aAlong', new THREE.BufferAttribute(along, 1)); g.setAttribute('aKind', new THREE.BufferAttribute(kd, 1)); g.setIndex(idx); return g;
}
function addRoute(d, di) { for (let i = 0; i < d.stops.length - 1; i++) { const seg = segment(d.stops[i].s, d.stops[i + 1].s); if (!seg) continue; const g = ribbon(seg.parts); if (!g) continue;
  const m = new THREE.Mesh(g, routeMats[di]); m.frustumCulled = false; m.renderOrder = 3 + di * .01; routeGroup.add(m); } }
/** 單日檢視時，有一台機車沿著當天的路線一站一站騎；搭船的那一段換成交通船 */
let rider = null; const riderObj = { bike: null, boat: null };
function buildRider() { rider = null; if (riderObj.bike) riderObj.bike.visible = riderObj.boat.visible = false; if (isOverview()) return;
  const d = day(), pts = [], kind = [], len = [0], stops = [];
  for (let i = 0; i < d.stops.length - 1; i++) { const seg = segment(d.stops[i].s, d.stops[i + 1].s); if (!seg) continue;
    for (const part of seg.parts) for (const [x, z] of part.pts) { const n = pts.length; if (n) { const l = Math.hypot(x - pts[n - 1][0], z - pts[n - 1][1]); if (l < .01) continue; len.push(len[n - 1] + l); } pts.push([x, z]); kind.push(part.kind ? 1 : 0); }
    stops.push(len[len.length - 1]); }
  if (pts.length > 1) rider = { pts, kind, len, stops, total: len[len.length - 1], u: 0, i: 0, s: 0, wait: 1.2, yaw: null }; }
function updateRider(dt) { const r = rider, { bike, boat } = riderObj; if (!r || !bike || state.g3d) return;
  if (r.wait > 0) r.wait -= dt; else r.u += dt * (r.kind[Math.min(r.i + 1, r.kind.length - 1)] ? clamp(cam.dist * .16, 5, 60) : clamp(cam.dist * .055, 1.1, 14));
  if (r.s < r.stops.length && r.u >= r.stops[r.s]) { r.u = r.stops[r.s]; r.s++; r.wait = r.s === r.stops.length ? 2.5 : .9; }                 // 每一站停一下
  if (r.u >= r.total && r.wait <= 0) { r.u = 0; r.i = 0; r.s = 0; r.wait = 1.2; r.yaw = null; }
  while (r.i < r.len.length - 2 && r.len[r.i + 1] < r.u) r.i++;
  const a = r.pts[r.i], b = r.pts[r.i + 1], f = clamp((r.u - r.len[r.i]) / Math.max(r.len[r.i + 1] - r.len[r.i], 1e-4), 0, 1), x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f, sea = r.kind[r.i + 1] === 1;
  let yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]); if (r.yaw != null) { let dy = yaw - r.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); yaw = r.yaw + dy * Math.min(1, dt * 7); } r.yaw = yaw;
  const o = sea ? boat : bike; bike.visible = !sea; boat.visible = sea; o.position.set(x, sea ? .1 : Math.max(heightAt(x, z), 0) + .05, z); o.rotation.y = yaw;
  if (!sea && r.wait <= 0) for (const w of bike.userData.wheels) w.rotation.z -= dt * 14; }
function rebuildRoute() {
  routeGroup.traverse(o => o.geometry && o.geometry.dispose()); routeGroup.clear(); const ov = isOverview();
  routeMats.forEach((m, i) => { m.uniforms.uOff.value = ov ? .75 + i * .42 : 0; });       // 總覽：每天的線靠右錯開，來回、不同天都看得到
  if (ov) state.days.forEach((d, i) => addRoute(d, i)); else addRoute(day(), state.active);
  routeU.uHalf.value = ov ? 2.6 : 4.6; renderStats(); buildRider();
}

/* =====================================================================
 * 7. 地標模型、海龜、交通船（模型本體在 models.js）
 * ===================================================================== */
const modelGroup = new THREE.Group(); scene.add(modelGroup); const animated = [], scaled = [];
const castAll = m => { m.traverse(o => { if (o.isMesh) { o.castShadow = !o.userData.noShadow && !o.material.transparent; o.receiveShadow = !o.material.transparent; } }); return m; };
const wakeMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: routeU.uTime },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float uTime; varying vec2 vUv; ${NOISE_GLSL} void main(){ float x = abs(vUv.x - .5) * 2.0, y = vUv.y; float w = mix(.12, 1.0, y);
    float a = (1.0 - smoothstep(w * .55, w, x)) * (1.0 - y) * (.55 + .45 * ns(vec2(vUv.x * 9.0, y * 26.0 - uTime * 2.0))); float core = (1.0 - smoothstep(0.0, .3, x / w)) * (1.0 - y) * (1.0 - y);
    gl_FragColor = vec4(vec3(1.0), clamp(a * .55 + core * .5, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }` });
function rebuildModels() { shadowDirty = true;
  modelGroup.traverse(o => o.geometry && o.geometry.dispose()); modelGroup.clear(); animated.length = 0; scaled.length = 0;
  for (const s of SPOTS) { s.h0 = 2; const fn = BUILD[s.model]; if (!fn || state.g3d) continue; const m = castAll(fn()), p = s.water ? s.raw.clone() : s.pos.clone();
    if (s.water) { if (['snorkel', 'semisub'].includes(s.model)) { const gx = sdfAt(p.x + 2, p.z) - sdfAt(p.x - 2, p.z), gz = sdfAt(p.x, p.z + 2) - sdfAt(p.x, p.z - 2), l = Math.hypot(gx, gz) || 1; for (let k = 0; k < 60 && sdfAt(p.x, p.z) > -5; k++) { p.x -= gx / l; p.z -= gz / l; } }
      p.y = s.model === 'vase' ? -.25 : s.model === 'reef' ? Math.max(heightAt(p.x, p.z), .02) : .04; } else p.y = heightAt(p.x, p.z);
    m.position.copy(p); m.rotation.y = s.rot || 0; modelGroup.add(m); s.modelObj = m; s.h0 = new THREE.Box3().setFromObject(m).max.y - Math.max(p.y, 0);
    scaled.push({ o: m, k: s.mainland ? .85 : 1, far: 300, min: .2, spot: s }); m.scale.setScalar(s.mainland ? .85 : 1);
    if (m.userData.beam) animated.push({ type: 'beam', o: m });
    m.traverse(o => { if (o.userData.bob) animated.push({ type: 'bob', o, y: o.position.y, ph: hash(o.id, 3) * 6 }); }); }
  if (state.g3d) return;
  // 海龜：在常見出沒的淺海緩緩游動，偶爾浮上水面換氣
  // 每個出沒點一群：很高 5 隻、高 4、中 3、其他 2（數量只是示意，等級與來源在 data.js 的 TURTLE_SPOTS）
  const turtle0 = castAll(makeTurtle()); turtle0.traverse(o => { o.castShadow = false; }); const ringGeo = new THREE.RingGeometry(.86, 1, 40);
  TURTLE_SPOTS.forEach((ts, i) => { const p0 = toLocal(ts.lat, ts.lon), c = new THREE.Vector3(p0.x, 0, p0.z); const gx = sdfAt(c.x + 2, c.z) - sdfAt(c.x - 2, c.z), gz = sdfAt(c.x, c.z + 2) - sdfAt(c.x, c.z - 2), l = Math.hypot(gx, gz) || 1;
    for (let k = 0; k < 80 && sdfAt(c.x, c.z) > -12; k++) { c.x -= gx / l; c.z -= gz / l; }
    ts.pos = c; const n = 1 + (TLV[ts.level] || 1);
    for (let k = 0; k < n; k++) { const t = turtle0.clone(); t.userData = { fl: t.children.slice(-4) }; modelGroup.add(t); /* clone 共用幾何與材質；鰭是最後 4 個子物件 */ const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 4; modelGroup.add(ring);
      const cc = c.clone(); cc.x += (hash(i, k) - .5) * 5; cc.z += (hash(k, i + 7) - .5) * 5;
      animated.push({ type: 'turtle', o: t, ring, c: cc, ph: i * 1.9 + k * 2.6, r: 3 + ((i + k) % 3) * 1.3 }); scaled.push({ o: t, k: k ? 1.25 : 1.6, far: 170, min: .16 }); }
    if (!ts.lab) { const el = document.createElement('button'); el.className = 'tk lv' + (TLV[ts.level] || 0); el.innerHTML = `${TURTLE_SVG}<b>${esc(ts.level ? '機率' + ts.level : '有出沒')}</b>`; el.title = `海龜出沒點：${ts.name}（遇見機率 ${ts.level || '資料不足'}）`; el.setAttribute('aria-label', el.title);
      el.addEventListener('click', e => { e.stopPropagation(); openTurtleGuide(ts.id); }); const lab = new CSS2DObject(el); lab.center.set(.5, 1); lab.position.set(c.x, .5, c.z); scene.add(lab); ts.lab = lab; turtleLabels.push({ ts, el, lab, w: 0, h: 0 }); } });
  // 交通船：沿 OSM 的東琉線航線來回，船尾拖著航跡
  for (let i = 0; i < 2; i++) { const f = castAll(ferryBoat(9)), wake = new THREE.Mesh(new THREE.PlaneGeometry(5, 26, 1, 1), wakeMat); wake.rotation.x = -Math.PI / 2; wake.rotation.z = Math.PI / 2; wake.position.set(-15.5, .02, 0); wake.renderOrder = 2.5; f.add(wake);
    modelGroup.add(f); animated.push({ type: 'ferry', o: f, ph: i * .5 }); scaled.push({ o: f, k: 1.15, far: 320, min: .28 }); }
  // 行程機車／行程船（位置由 updateRider 控制）
  riderObj.bike = castAll(scooter()); riderObj.boat = castAll(ferryBoat(9)); riderObj.bike.visible = riderObj.boat.visible = false; modelGroup.add(riderObj.bike, riderObj.boat);
  scaled.push({ o: riderObj.bike, k: 5.5, far: 520, min: .03 }, { o: riderObj.boat, k: 1.3, far: 320, min: .28 });
}
const ferryCurve = () => ferryCurve.c || (ferryCurve.c = new THREE.CatmullRomCurve3(FERRY.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal'));

/* =====================================================================
 * 8. 標記（地圖圖釘＋名稱；擠在一起時自動收成小圓點）
 * ===================================================================== */
const markerGroup = new THREE.Group(); scene.add(markerGroup); const markers = [];
const TLV = { '很高': 4, '高': 3, '中': 2, '低': 1 }, turtleLabels = [];
const TURTLE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="11.5" cy="12.5" rx="6.2" ry="4.8" fill="currentColor"/><circle cx="19.3" cy="11.2" r="2.2" fill="currentColor"/><path d="M7 8.8 4.4 6M7 16.2l-2.6 2.8M15 8.5l1.8-2.9M15 16.5l1.8 2.9" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
function rebuildMarkers() {
  markers.forEach(m => m.lab.removeFromParent()); markers.length = 0; markerGroup.clear();
  const info = new Map(), add = (di, d) => d.stops.forEach((st, i) => { if (!info.has(st.s)) info.set(st.s, []); info.get(st.s).push({ di, n: i + 1 }); });
  if (isOverview()) state.days.forEach((d, i) => add(i, d)); else add(state.active, day());
  const used = usedAnywhere();
  for (const s of SPOTS) { const it = info.get(s.id), el = document.createElement('div'); let prio;
    if (it) { const badges = isOverview() ? [...new Set(it.map(x => x.di))].map(k => `<span class="n" style="background:${DAY_COLORS[k]}">${esc(state.days[k].md)}</span>`).join('') : `<span class="n" style="background:${DAY_COLORS[it[0].di]}">${it.map(x => x.n).join('·')}</span>`;
      el.className = 'mk'; el.innerHTML = `<div class="b">${badges}<span class="t">${esc(s.name.replace(/（.*?）/g, ''))}</span></div><i class="stem"></i>`; prio = 100 - it[0].n - it[0].di * .1; }
    else { el.className = 'mk dot' + (!used.has(s.id) ? ' cand' : ''); el.innerHTML = `<div class="b"><span class="n"></span><span class="t">${esc(s.name.replace(/（.*?）/g, ''))}</span></div><i class="stem"></i>`; prio = used.has(s.id) ? 20 : 10; }
    el.addEventListener('click', e => { e.stopPropagation(); selectSpot(s.id, true); }); el.addEventListener('mouseenter', () => setHover(s.id)); el.addEventListener('mouseleave', () => setHover(null));
    const lab = new CSS2DObject(el); lab.center.set(.5, 1); lab.position.copy(s.pos); markerGroup.add(lab); markers.push({ s, el, lab, prio, w: 0, h: 0 }); }
  declutter.dirty = true;
}
function setHover(id) { if (state.hovered === id) return; state.hovered = id; for (const m of markers) m.el.classList.toggle('hl', m.s.id === id); canvas.style.cursor = id ? 'pointer' : ''; declutter.dirty = true; }
const _v = new THREE.Vector3();
function declutter() {
  const placed = [], W = innerWidth, H = innerHeight; const list = [...markers].sort((a, b) => (b.s.id === state.hovered) - (a.s.id === state.hovered) || b.prio - a.prio);
  for (const m of list) { if (!m.w) { m.el.classList.remove('mini'); m.w = m.el.offsetWidth; m.h = m.el.offsetHeight; if (!m.w) continue; }
    if (street.on && (m.lab.position.x - street.x) ** 2 + (m.lab.position.z - street.z) ** 2 > 60 * 60) { m.el.classList.add('gone'); continue; }
    _v.copy(m.lab.position).project(camera); if (_v.z > 1 || _v.z < -1) continue; const x = (_v.x * .5 + .5) * W, y = (-_v.y * .5 + .5) * H;
    const full = [x - m.w / 2 - 3, y - m.h - 2, x + m.w / 2 + 3, y + 2], mini = [x - 13, y - 34, x + 13, y + 2], hit = r => placed.some(p => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1]);
    const small = hit(full); m.el.classList.toggle('mini', small); m.el.classList.toggle('gone', small && m.prio < 50 && hit(mini)); placed.push(small ? mini : full); }
  for (const m of turtleLabels) { if (!m.w) { m.el.classList.remove('mini'); m.w = m.el.offsetWidth; m.h = m.el.offsetHeight; if (!m.w) continue; }                    // 海龜機率標籤：讓位給景點圖釘，太遠或街景時不顯示
    _v.copy(m.lab.position).project(camera); const x = (_v.x * .5 + .5) * W, y = (-_v.y * .5 + .5) * H, r = [x - m.w / 2 - 2, y - m.h - 2, x + m.w / 2 + 2, y + 2], hit = q => placed.some(p => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1]);
    const off = _v.z > 1 || _v.z < -1 || street.on || state.g3d || cam.dist > 1500, small = !off && hit(r);               // 擠的時候縮成小圖示（墊在圖釘下面露出一角），只有太遠／街景時才藏起來
    m.el.classList.toggle('mini', small); m.el.classList.toggle('gone', off); if (!off && !small) placed.push(r); }
}

/* =====================================================================
 * 9. 攝影機：地圖式操作（camera.js）＋飛行動畫
 * ===================================================================== */
const panel = $('#panel');
const cam = new MapCamera(camera, canvas, { heightAt, bounds: { x0: RG_RECT.x0 + 600, x1: RG_RECT.x1 - 600, z0: RG_RECT.z0 + 600, z1: RG_RECT.z1 - 600 }, minDist: 7, maxDist: 5200, maxPhi: 1.4 });
cam.set({ x: 0, z: 0, dist: 2600, theta: -.5, phi: .35 }); cam.apply();
let flyTween = null;
cam.onStart = () => { if (flyTween) { flyTween.kill(); flyTween = null; } if (state.cine) stopCine(); };
function flyTo(t, dist, { theta, phi, dur = 1.5, ease = 'power3.inOut' } = {}) {
  if (street.on) exitStreet(true); if (flyTween) flyTween.kill(); const s = cam.get(); let th = theta ?? s.theta; th = s.theta + ((((th - s.theta) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  cam.vel.set(0, 0, 0); cam.zoomGoal = null;
  return (flyTween = gsap.to(s, { x: t.x, z: t.z, dist: clamp(dist, cam.minDist, cam.maxDist), theta: th, phi: phi ?? s.phi, duration: dur, ease, onUpdate: () => cam.set(s), onComplete: () => { flyTween = null; } }));
}
/** 把一群點放進畫面（會避開側欄／底部抽屜） */
function flyToPoints(pts, opt = {}) { if (!pts.length) return;
  const rail = $('#rail'), bar = $('#topbar'), mobile = compact(), open = !panel.classList.contains('collapsed') && !state.cine;      // 被 UI 擋住的範圍直接量 DOM，各種螢幕尺寸都準
  const left = state.cine ? 0 : (!mobile && open ? panel.offsetLeft + panel.offsetWidth : rail.offsetLeft + rail.offsetWidth) + 8, bottom = state.cine ? 0 : mobile ? (open ? panel.offsetHeight : 66) : 0, top = state.cine ? 0 : bar.offsetTop + bar.offsetHeight + 6;
  const uw = innerWidth - left, uh = innerHeight - top - bottom, vf = camera.fov * Math.PI / 180, th = opt.theta ?? cam.theta, ph = opt.phi ?? clamp(cam.phi, .5, 1.0);
  // 以鏡頭的左右／前後兩個方向量出這群點的範圍，再算出剛好塞進「沒被面板擋住的區域」的距離
  const rx = Math.cos(th), rz = -Math.sin(th), fx = -Math.sin(th), fz = -Math.cos(th); let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
  for (const p of pts) { const a = p.x * rx + p.z * rz, b = p.x * fx + p.z * fz; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
  const ha = (a1 - a0) / 2 + 10, hb = (b1 - b0) / 2 + 10, ca = (a0 + a1) / 2, cb = (b0 + b1) / 2, tv = Math.tan(vf / 2), pad = mobile ? 1.22 : 1.16;
  const dist = Math.max(ha / (tv * camera.aspect * uw / innerWidth), hb * Math.max(Math.cos(ph), .34) / (tv * uh / innerHeight)) * pad + hb * Math.sin(ph) * .6;
  const wpp = 2 * tv * dist / innerHeight, ox = -(left / 2) * wpp, oy = ((bottom - top) / 2) * wpp / Math.max(Math.cos(ph), .35);       // 把畫面中心移到「看得到的區域」中央
  return flyTo({ x: ca * rx + cb * fx + rx * ox - fx * oy, z: ca * rz + cb * fz + rz * ox - fz * oy }, dist, { theta: th, phi: ph, dur: 1.7, ...opt }); }
const dayPoints = () => isOverview() ? COAST.map(([x, z]) => new THREE.Vector3(x, 0, z)) : day().stops.map(st => spotById[st.s].pos);      // 總覽先看小琉球全島（東港按上方「東港」）
const flyToDay = opt => flyToPoints(dayPoints(), opt);

/* =====================================================================
 * 10. UI：左側日期 rail、行程面板
 * ===================================================================== */
function renderRail() {
  $('#rail').innerHTML = `<button class="ri map${isOverview() ? ' active' : ''}" data-i="-1" aria-label="地圖總覽"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg><b style="font-size:13px">地圖</b><small>總覽</small></button><div class="rsep"></div>`
    + state.days.map((d, i) => `<button class="ri${i === state.active ? ' active' : ''}" data-i="${i}" aria-label="${esc(d.md)}"><i style="background:${DAY_COLORS[i]}"></i><b>${esc(d.md)}</b><small>${esc(d.wd)}</small></button>`).join('');
  $('#rail').querySelectorAll('.ri').forEach(b => b.onclick = () => setDay(+b.dataset.i));
}
function renderStats() {
  if (isOverview()) { let km = 0, mkm = 0, f = 0, n = 0; state.days.forEach(d => { const s = dayStats(d); km += s.km; mkm += s.mkm; f += s.f; n += d.stops.length; });
    $('#stats').innerHTML = `<span>島上騎乘<br><b>${km.toFixed(1)} km</b></span><span>東港移動<br><b>${mkm.toFixed(1)} km</b></span><span>總站數<br><b>${n}</b></span><span>交通船<br><b>${f} 趟</b></span>`; return; }
  const s = dayStats(day()), min = Math.round(s.km / CONFIG.SCOOTER_KMH * 60);
  $('#stats').innerHTML = (s.km > 0 ? `<span>島上騎乘<br><b>${s.km.toFixed(1)} km</b></span><span>約<br><b>${min} 分鐘</b></span>` : '') + (s.mkm > 0 ? `<span>東港移動<br><b>${s.mkm.toFixed(1)} km</b></span>` : '') + (s.f ? `<span>交通船<br><b>${s.f} 趟</b></span>` : '');
}
let drag = null;
function renderPanel() {
  const ov = isOverview(); $('#optRow').style.display = ov ? 'none' : 'flex';
  if (ov) { $('#dayTitle').textContent = '地圖總覽｜6 天行程'; $('#dayDate').textContent = '1/29（五）– 2/3（三）・每天一個顏色';
    $('#stopList').innerHTML = ''; $('#dayCards').innerHTML = state.days.map((d, i) => { const s = dayStats(d); return `<button class="dcard" data-i="${i}"><i style="background:${DAY_COLORS[i]}"></i><span><b>${esc(d.md)}（${esc(d.wd.slice(1))}）</b><span class="t">${esc(d.title)}</span><br><span class="k">${d.stops.length} 站${s.km > 0 ? `・島上 ${s.km.toFixed(1)} km` : ''}${s.mkm > 0 ? `・東港 ${s.mkm.toFixed(1)} km` : ''}${s.f ? '・搭船' : ''}</span></span></button>`; }).join('');
    $('#dayCards').querySelectorAll('.dcard').forEach(b => b.onclick = () => setDay(+b.dataset.i));
    $('#tip').textContent = '點左側日期或上面的卡片，進入當天行程。路線走的是 OpenStreetMap 的真實道路；地標模型是放大的示意造型，靠近會縮回接近真實大小。標註「估計」的座標請以 Google 地圖確認。';
    $('#legend').innerHTML = state.days.map((d, i) => `<i style="background:${DAY_COLORS[i]}"></i>${esc(d.md)} ${esc(d.title.split('→')[0])}`).join('<br>');
  } else {
    const d = day(), n = d.stops.length; $('#dayCards').innerHTML = '';
    $('#dayTitle').textContent = `${d.md}｜${d.title}`; $('#dayDate').textContent = `${d.wd}・${n} 站`;
    const ul = $('#stopList');
    ul.innerHTML = d.stops.map((st, i) => { const s = spotById[st.s]; return `<li class="stop${i === state.cursor ? ' cursor' : ''}" data-i="${i}"><span class="handle" aria-label="拖曳排序">⋮⋮</span><span class="badge" style="background:${DAY_COLORS[state.active]}">${i + 1}</span>
      <div class="info"><div class="time">${esc(st.t)}</div><div class="name">${esc(s.name)}</div><div class="note">${esc(st.n)}</div></div>
      <div class="ctrl"><button data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="上移">▲</button><button data-a="down" ${i === n - 1 ? 'disabled' : ''} aria-label="下移">▼</button></div></li>`; }).join('');
    ul.querySelectorAll('.stop').forEach(li => { const i = +li.dataset.i;
      li.querySelector('.info').onclick = () => { state.cursor = i; renderPanel(); selectSpot(d.stops[i].s, true); };
      li.querySelector('[data-a=up]').onclick = () => moveStop(i, i - 1); li.querySelector('[data-a=down]').onclick = () => moveStop(i, i + 1);
      const h = li.querySelector('.handle');
      h.addEventListener('pointerdown', e => { e.preventDefault(); h.setPointerCapture(e.pointerId); drag = { from: i, to: i }; li.classList.add('dragging'); });
      h.addEventListener('pointermove', e => { if (!drag) return; const items = [...ul.children]; items.forEach(x => x.classList.remove('db', 'da')); let idx = items.length - 1, before = false;
        for (let k = 0; k < items.length; k++) { const r = items[k].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { idx = k; before = true; break; } }
        if (before) { items[idx].classList.add('db'); drag.to = idx > drag.from ? idx - 1 : idx; } else { items[idx].classList.add('da'); drag.to = idx; }
        const bx = ul.parentElement.getBoundingClientRect(); if (e.clientY < bx.top + 40) ul.parentElement.scrollTop -= 8; else if (e.clientY > bx.bottom - 40) ul.parentElement.scrollTop += 8; });
      const end = () => { if (!drag) return; const { from, to } = drag; drag = null; if (from !== to) moveStop(from, to); else renderPanel(); };
      h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end); });
    $('#tip').textContent = '拖曳 ⋮⋮ 或用 ▲▼ 調整順序，路線會立刻沿真實道路重算。排序後時間不會自動改，記得自己調整。';
    $('#legend').innerHTML = `<i style="background:${DAY_COLORS[state.active]}"></i>${esc(d.md)} 路線（箭頭＝前進方向）<br><i class="dash" style="color:${DAY_COLORS[state.active]}"></i>交通船航線<br><i class="dotl"></i>還沒排的候選景點`;
  }
  const used = usedAnywhere(), pool = SPOTS.filter(s => !s.mainland && !used.has(s.id));
  $('#pool').innerHTML = pool.length ? pool.map(s => { const par = s.partOf && SPOTS.find(q => q.id === s.partOf), on = par && state.days.some(d => d.stops.some(st => st.s === par.id));          // 其實在已排景點的範圍內 → 標出來，免得以為沒去到
    return `<button class="chip${on ? ' part' : ''}" data-id="${s.id}">${esc(s.name)}${on ? `<small>在${esc(par.name.replace(/（.*?）/g, ''))}內</small>` : ''}</button>`; }).join('') : '<span class="tip">都排進去了</span>';
  $('#pool').querySelectorAll('.chip').forEach(b => b.onclick = () => selectSpot(b.dataset.id, true));
}
function refresh() { save(); renderPanel(); rebuildMarkers(); rebuildRoute(); }
function moveStop(from, to) { const a = day().stops; if (to < 0 || to >= a.length) return; const [it] = a.splice(from, 1); a.splice(to, 0, it); state.cursor = to; refresh(); }
function setDay(i) { state.active = i; state.cursor = 0; document.body.classList.toggle('ov', i < 0); renderRail(); refresh(); flyToDay(i < 0 ? { theta: -.5, phi: .9 } : {}); closeModal(); }
function setNext(id) {
  if (isOverview()) { toast('先從左側選一天，再把景點加進那一天'); return; }
  const a = day().stops, c = clamp(state.cursor, 0, a.length - 1); let j = a.findIndex((st, k) => st.s === id && k > c); if (j < 0) j = a.findIndex(st => st.s === id);
  if (j >= 0 && j !== c) { const [it] = a.splice(j, 1); const at = j < c ? c : c + 1; a.splice(at, 0, it); state.cursor = at; }
  else if (j < 0) { a.splice(c + 1, 0, { s: id, t: '（自訂時間）', n: '新加入的景點' }); state.cursor = c + 1; }
  refresh(); toast(`已把「${spotById[id].name}」排在第 ${state.cursor + 1} 站`); }
const bearing = id => { const p = spotById[id].pos; return Math.atan2(p.x, -p.z); };
function optimize(mode) {
  const a = day().stops, slots = a.map((st, i) => i).filter(i => !spotById[a[i].s].mainland); if (slots.length < 3) { toast('島上的站太少，不需要最佳化'); return; }
  const sub = slots.map(i => a[i]), first = sub[0]; let rest = sub.slice(1), ordered;
  if (mode === 'short') { const all = [first, ...rest], n = all.length, D = all.map(x => all.map(y => segCost(x.s, y.s))); let route = [0], left = new Set(rest.map((_, k) => k + 1));
    while (left.size) { const last = route[route.length - 1]; let best = -1, bd = Infinity; for (const k of left) if (D[last][k] < bd) { bd = D[last][k]; best = k; } route.push(best); left.delete(best); }
    const cost = r => { let s = 0; for (let k = 0; k < r.length - 1; k++) s += D[r[k]][r[k + 1]]; return s; }; let imp = true;
    while (imp) { imp = false; for (let i = 1; i < n - 1; i++) for (let k = i + 1; k < n; k++) { const r = [...route.slice(0, i), ...route.slice(i, k + 1).reverse(), ...route.slice(k + 1)]; if (cost(r) + 1e-6 < cost(route)) { route = r; imp = true; } } }
    ordered = route.map(k => all[k]);
  } else { const b0 = bearing(first.s), norm = v => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    rest.sort((p, q) => { const dp = norm(bearing(p.s) - b0), dq = norm(bearing(q.s) - b0); return mode === 'cw' ? dp - dq : dq - dp; }); ordered = [first, ...rest]; }
  slots.forEach((slot, k) => a[slot] = ordered[k]); state.cursor = 0; refresh(); toast('已重新排序（第一站固定）。時間欄位沒有跟著改，記得自己調整'); }

/* =====================================================================
 * 11. 景點詳情視窗、照片輪播（本機靜態照片，可左右滑）、燈箱
 * ===================================================================== */
const SRC_NAME = { dbnsa: '大鵬灣國家風景區官網', wikidata: 'Wikidata', osm: 'OpenStreetMap', est: '估計' };
function photoList(s) { const list = (PHOTOS[s.id] || []).map((p, i) => ({ ...p, i, credit: [p.author, p.license].filter(Boolean).join('・') }));
  if (!list.length) list.push({ src: placeholder(s, 0), caption: '還沒有授權照片', credit: '', page: '', i: 0 }); return list; }
function wireImg(img, s, p) { let tried = false; img.onerror = () => { if (!tried && p.remote) { tried = true; img.src = p.remote; } else { img.onerror = null; img.src = placeholder(s, p.i, '照片載入失敗'); } }; }
function selectSpot(id, open) { const s = spotById[id]; if (!isOverview()) { const k = day().stops.findIndex(st => st.s === id); if (k >= 0) { state.cursor = k; renderPanel(); } }
  setHover(id); flyTo(s.pos, s.mainland ? 110 : 95, { phi: clamp(cam.phi, .75, 1.05) }); if (open) openModal(id); }
function openModal(id) { $('#card').className = 'card';
  const s = spotById[id], ph = photoList(s), inDay = !isOverview() && day().stops.some(st => st.s === id), days = state.days.map((d, i) => d.stops.some(st => st.s === id) ? i : -1).filter(i => i >= 0);
  const gq = encodeURIComponent((s.mainland ? '東港 ' : '小琉球 ') + s.name.replace(/（.*?）/g, ''));
  // 別名／包含的小景點／所屬景點：免得在別處看到另一個名字，以為是還沒去的點
  const shortName = sp => sp.name.replace(/（.*?）/g, ''), parent = s.partOf ? SPOTS.find(q => q.id === s.partOf) : null, parentDays = parent ? state.days.map((d, i) => d.stops.some(st => st.s === parent.id) ? i : -1).filter(i => i >= 0) : [];
  const kids = SPOTS.filter(q => q.partOf === s.id), inclAll = [...(s.incl || []), ...kids.map(shortName).flatMap(n => n.split('・'))].filter((v, i, a) => a.indexOf(v) === i);
  const aka = (s.alias || inclAll.length || parent) ? `<dl class="aka">${s.alias ? `<div><dt>又稱</dt><dd>${s.alias.map(esc).join('、')}</dd></div>` : ''}${inclAll.length ? `<div><dt>範圍內還有</dt><dd>${inclAll.map(esc).join('、')}<small>（來這裡就一起看到了）</small></dd></div>` : ''}${parent ? `<div><dt>位置</dt><dd>在「${esc(shortName(parent))}」的範圍內，是同一段海岸</dd></div>` : ''}</dl>` : '';
  const tsp = TURTLE_SPOTS.find(t => t.spot === id);
  $('#card').innerHTML = `<div class="car"><button class="close" id="mClose" aria-label="關閉">×</button>
    <div class="slides" id="slides">${ph.map(p => `<div class="slide"><img ${p.i ? 'loading="lazy"' : ''} alt="${esc(p.caption)}" src="${esc(p.src)}" data-i="${p.i}"><div class="cap">${esc(p.caption)}${p.credit ? `<small>${esc(p.credit)}</small>` : ''}</div></div>`).join('')}</div>
    ${ph.length > 1 ? `<button class="navb p" id="pv" aria-label="上一張">‹</button><button class="navb nx" id="nx" aria-label="下一張">›</button><div class="count" id="count">1 / ${ph.length}</div>` : ''}</div>
    ${ph.length > 1 ? `<div class="thumbs" id="thumbs">${ph.map(p => `<button class="${p.i ? '' : 'on'}" data-i="${p.i}" aria-label="第 ${p.i + 1} 張"><img loading="lazy" alt="" src="${esc(p.src)}"></button>`).join('')}</div>` : ''}
    <div class="cb"><h2>${esc(s.name)}</h2>${aka}
    <div class="tags">${days.map(i => `<span style="background:${DAY_COLORS[i]};color:#fff">${esc(state.days[i].md)}</span>`).join('')}${s.mainland ? '<span class="c">東港・本島</span>' : ''}${!days.length ? (parentDays.length ? `<span class="c">在「${esc(shortName(parent))}」範圍內，${parentDays.map(i => esc(state.days[i].md)).join('、')} 會到</span>` : '<span class="c">還沒排進行程</span>') : ''}${(s.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</div>
    <p class="intro">${esc(s.intro)}</p>
    <div class="grid"><div><b>建議停留</b>${esc(s.stay)}</div><div><b>最佳時段</b>${esc(s.best)}</div><div class="w"><b>潮汐／注意事項</b>${esc(s.tide)}</div><div class="w"><b>交通貼士</b>${esc(s.transport)}</div></div>
    ${tsp ? `<div class="tsp"><span class="lvc lv${TLV[tsp.level] || 0}">${TURTLE_SVG}海龜遇見機率：${esc(tsp.level || '資料不足')}</span><span>${esc(tsp.how || '')}</span></div>` : ''}
    <div class="acts">${tsp || ['snorkel', 'subboat'].includes(id) ? '<button id="mTurtle">海龜與浮潛指南</button>' : ''}<button class="pri" id="mNext">${isOverview() ? '先選一天再加入' : (inDay ? '設為下一站' : '加入今天（下一站）')}</button><button id="mFocus">在 3D 地圖上聚焦</button>
      <a href="https://www.google.com/maps/search/?api=1&query=${gq}" target="_blank" rel="noopener">Google 地圖</a><a href="https://www.google.com/search?tbm=isch&q=${gq}" target="_blank" rel="noopener">更多照片</a></div>
    <div class="coord">座標（${s.approx ? '估計' : esc(SRC_NAME[s.src] || '')}）${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}${ph.some(p => p.page) ? '・照片來自 Wikimedia Commons，點開大圖可看作者與授權' : ''}</div></div>`;
  $('#modal').classList.add('open'); $('#mClose').onclick = closeModal; $('#mNext').onclick = () => { setNext(id); if (!isOverview()) closeModal(); };
  $('#mFocus').onclick = () => { closeModal(); flyTo(s.pos, 42, { phi: 1.08 }); }; if ($('#mTurtle')) $('#mTurtle').onclick = () => openTurtleGuide(tsp?.id);
  const sl = $('#slides'); sl.scrollLeft = 0;
  sl.querySelectorAll('img').forEach(img => { wireImg(img, s, ph[+img.dataset.i]); img.onclick = () => openLightbox(s, ph, +img.dataset.i); });
  if (ph.length > 1) { const go = i => sl.scrollTo({ left: clamp(i, 0, ph.length - 1) * sl.clientWidth, behavior: 'smooth' }), cur = () => Math.round(sl.scrollLeft / sl.clientWidth);
    $('#pv').onclick = () => go(cur() - 1); $('#nx').onclick = () => go(cur() + 1); const th = $('#thumbs'); th.querySelectorAll('button').forEach(b => { b.onclick = () => go(+b.dataset.i); wireImg(b.firstChild, s, ph[+b.dataset.i]); });
    sl.onscroll = () => { const i = cur(); $('#count').textContent = `${i + 1} / ${ph.length}`; th.querySelectorAll('button').forEach((b, k) => { b.classList.toggle('on', k === i); if (k === i) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }); }; }
}
function closeModal() { $('#modal').classList.remove('open'); }
/* 海龜與浮潛指南：出沒點＋遇見機率、評價好的浮潛業者、報名時間、規定、資料來源（內容都在 data.js，附來源與查詢日期） */
function openTurtleGuide(focus) { const card = $('#card'), lvc = l => `<span class="lvc lv${TLV[l] || 0}">${esc(l || '資料不足')}</span>`, link = u => `<a href="${esc(u)}" target="_blank" rel="noopener">`;
  const srcRef = (arr, list) => (arr || []).map(i => list[i] ? `${link(list[i].u)}[${i + 1}]</a>` : '').join('');
  const pts = arr => `<ul class="pts">${arr.map(x => `<li>${esc(x.t ?? x)} ${srcRef(x.src, TURTLE_INFO.sources)}</li>`).join('')}</ul>`;
  if (state.cine) stopCine(); closeGoogleStreet(); card.className = 'card guide';
  card.innerHTML = `<div class="gh"><h2>${TURTLE_SVG}海龜與浮潛</h2><button class="close" id="mClose" aria-label="關閉">×</button></div><div class="cb">
    <p class="intro">${esc(TURTLE_INFO.intro)}</p>
    <h3>海龜出沒點與遇見機率</h3><p class="tip">${esc(TURTLE_INFO.levelNote)}</p>
    <ul class="tlist">${TURTLE_SPOTS.map(ts => `<li data-id="${esc(ts.id)}"${ts.id === focus ? ' class="on"' : ''}><div class="r"><button class="go" data-id="${esc(ts.id)}" title="在地圖上看">${esc(ts.name)}</button>${lvc(ts.level)}<span class="how">${esc(ts.how || '')}</span></div><p>${esc(ts.note || '')} ${srcRef(ts.src, TURTLE_INFO.sources)}</p></li>`).join('')}</ul>
    ${TURTLE_INFO.season?.length ? `<h3>這趟（一月底）要知道的</h3>${pts(TURTLE_INFO.season)}` : ''}
    ${TURTLE_INFO.facts?.length ? `<h3>有多少海龜</h3>${pts(TURTLE_INFO.facts)}` : ''}
    <h3>浮潛業者（網路評價，${esc(SNORKEL.checked)} 查詢）</h3><p class="tip">${esc(SNORKEL.note)}</p>
    <div class="shops">${SNORKEL.shops.map(sh => `<div class="shop"><div class="r"><b>${esc(sh.name)}</b>${sh.rating ? `<span class="rate">${esc(sh.rating)}</span>` : ''}</div>
      <dl>${[['位置', sh.area], ['費用', sh.price], ['時間', sh.time], ['包含', sh.incl], ['報名', sh.book], ['備註', sh.note]].filter(x => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${sh.url ? `${link(sh.url)}官方／訂位頁 ↗</a>` : ''}</div>`).join('')}</div>
    <h3>報名時間與注意事項</h3>${pts(SNORKEL.booking)}
    <h3>看海龜的規定</h3>${pts(TURTLE_INFO.rules)}
    <h3>資料來源</h3><ol class="srcs">${TURTLE_INFO.sources.map(x => `<li>${link(x.u)}${esc(x.t)}</a></li>`).join('')}</ol>
    ${SNORKEL.sources?.length ? `<p class="tip">浮潛業者資料：${SNORKEL.sources.map(x => `${link(x.u)}${esc(x.t)}</a>`).join('、')}</p>` : ''}</div>`;
  $('#modal').classList.add('open'); $('#mClose').onclick = closeModal;
  card.querySelectorAll('.go').forEach(b => b.onclick = () => { const ts = TURTLE_SPOTS.find(t => t.id === b.dataset.id); closeModal(); if (ts?.pos) flyTo({ x: ts.pos.x, z: ts.pos.z }, 55, { phi: 1.0, dur: 1.4 }); });
  card.scrollTop = 0; if (focus) card.querySelector('li.on')?.scrollIntoView({ block: 'center' }); }
$('#btnTurtle').onclick = () => openTurtleGuide();
const lb = { s: null, list: [], i: 0 };
function openLightbox(s, list, i) { Object.assign(lb, { s, list, i }); showLightbox(); $('#lb').classList.add('open'); }
function showLightbox() { const p = lb.list[lb.i], img = $('#lbImg'); wireImg(img, lb.s, p); img.src = p.src;
  $('#lbTxt').innerHTML = `${esc(p.caption)}<small>${lb.list.length > 1 ? `${lb.i + 1} / ${lb.list.length}・` : ''}${esc(p.credit || '')}${p.page ? ` ・ <a href="${esc(p.page)}" target="_blank" rel="noopener">來源與授權</a>` : ''}</small>`;
  $('#lbPrev').style.display = $('#lbNext').style.display = lb.list.length > 1 ? '' : 'none'; }
const lbStep = d => { if (lb.list.length > 1) { lb.i = (lb.i + d + lb.list.length) % lb.list.length; showLightbox(); } };
$('#lbPrev').onclick = e => { e.stopPropagation(); lbStep(-1); }; $('#lbNext').onclick = e => { e.stopPropagation(); lbStep(1); };
{ let sx = null; const el = $('#lb'); el.addEventListener('pointerdown', e => { sx = e.clientX; }); el.addEventListener('pointerup', e => { if (sx != null && Math.abs(e.clientX - sx) > 45) lbStep(e.clientX < sx ? 1 : -1); sx = null; }); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
$('#lbClose').onclick = () => $('#lb').classList.remove('open'); $('#lb').addEventListener('click', e => { if (e.target.id === 'lb') $('#lb').classList.remove('open'); });
addEventListener('keydown', e => { const lbOpen = $('#lb').classList.contains('open');
  if (e.key === 'Escape') { if (placing) setPlacing(false); if (gsv.on) return closeGoogleStreet(); if (state.cine) stopCine(); else if (street.on && !lbOpen && !$('#modal').classList.contains('open')) exitStreet(); else if (lbOpen) $('#lb').classList.remove('open'); else closeModal(); }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const d = e.key === 'ArrowLeft' ? -1 : 1; if (lbOpen) lbStep(d); else if ($('#modal').classList.contains('open')) { const sl = $('#slides'); sl && sl.scrollBy({ left: d * sl.clientWidth, behavior: 'smooth' }); } } });

/* =====================================================================
 * 12. 點擊與懸停（用螢幕距離挑最近的景點，手指粗也點得到）
 * ===================================================================== */
function pick(e, r = TOUCH ? 34 : 22) { let best = null, bd = r * r; for (const s of SPOTS) for (const y of [0, s.h0 * (s.modelObj ? s.modelObj.scale.x : 1) * .5]) { _v.set(s.pos.x, s.pos.y + y, s.pos.z).project(camera); if (_v.z > 1) continue;
  const d = ((_v.x * .5 + .5) * innerWidth - e.clientX) ** 2 + ((-_v.y * .5 + .5) * innerHeight - e.clientY) ** 2; if (d < bd) { bd = d; best = s.id; } } return best; }
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => { if (!down) return; const mv = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null; if (mv < 6 && dt < 500 && !state.cine) { const id = placing ? null : pick(e); if (id) selectSpot(id, true); else if (placing) dropPeg(e.clientX, e.clientY); else if (street.on) streetClick(e.clientX, e.clientY); } });
canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !cam.busy && !sdrag) setHover(pick(e)); });
function togglePanel(force) { const c = force ?? !panel.classList.contains('collapsed'); panel.classList.toggle('collapsed', c); document.body.classList.toggle('pc', c); $('#btnCollapse').textContent = compact() ? (c ? '︿' : '﹀') : (c ? '›' : '‹'); }
$('#btnCollapse').onclick = e => { e.stopPropagation(); togglePanel(); }; $('#openPanel').onclick = () => togglePanel(false);
$('#ph').addEventListener('click', e => { if (compact() && panel.classList.contains('collapsed') && !e.target.closest('button')) togglePanel(false); });
$('#optShort').onclick = () => optimize('short'); $('#optCW').onclick = () => optimize('cw'); $('#optCCW').onclick = () => optimize('ccw');
$('#optReset').onclick = () => { state.days[state.active] = clone(ITINERARY[state.active]); state.cursor = 0; refresh(); toast('已還原這一天的原始行程'); };
const islandPts = () => COAST.map(([x, z]) => new THREE.Vector3(x, 0, z));
$('#btnIsland').onclick = () => flyToPoints(islandPts(), { phi: .85 });
$('#btnDonggang').onclick = () => flyToPoints(SPOTS.filter(s => s.mainland).map(s => s.pos), { phi: .85 });
$('#btnDay').onclick = () => flyToDay();
$('#zIn').onclick = () => cam.zoomBy(.6); $('#zOut').onclick = () => cam.zoomBy(1 / .6);
// 旋轉：⟲／⟳ 點一下轉 45°、按住持續轉；指北針可以直接拖著轉，點一下轉回北方朝上
for (const [id, dir] of [['#rotL', -1], ['#rotR', 1]]) { const b = $(id); let t0 = 0;
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); t0 = performance.now(); cam.onStart && cam.onStart(); cam.spin = dir * 1.5; });
  const end = () => { if (!cam.spin) return; cam.spin = 0; if (performance.now() - t0 < 260) flyTo(cam.target, cam.dist, { theta: cam.theta + dir * Math.PI / 4, dur: .45, ease: 'power2.out' }); };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, end); }
{ const c = $('#compass'); let d = null, dragged = false;
  c.addEventListener('pointerdown', e => { const r = c.getBoundingClientRect(); d = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, x: e.clientX, y: e.clientY, a: null, on: false }; dragged = false; c.setPointerCapture(e.pointerId); });
  c.addEventListener('pointermove', e => { if (!d) return; if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) { d.on = dragged = true; cam.onStart && cam.onStart(); }
    if (!d.on) return; const a = Math.atan2(e.clientY - d.cy, e.clientX - d.cx); if (d.a != null) { let da = a - d.a; if (da > Math.PI) da -= Math.PI * 2; else if (da < -Math.PI) da += Math.PI * 2; cam.theta += da; } d.a = a; });
  for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, () => { d = null; });
  c.onclick = () => { if (dragged) { dragged = false; return; } flyTo(cam.target, cam.dist, { theta: 0, dur: .7 }); }; }
$('#btnTilt').onclick = () => flyTo(cam.target, cam.dist, { phi: cam.phi > .3 ? 0 : 1.05, dur: .8 });

/* =====================================================================
 * 13. 地圖設定（Google 金鑰選用）、Google 3D 實景（實驗性）、出處標示
 * ===================================================================== */
function updateAttr() { const a = $('#attr');
  if (state.g3d) { const arr = []; try { g3d.tiles.getAttributions(arr); } catch (e) {} a.textContent = 'Google' + (arr.length ? '｜' + arr.filter(x => x.type === 'string').map(x => x.value).join(' ') : '') + '｜道路 © OpenStreetMap contributors'; return; }
  a.textContent = (state.base === 'vector' ? '' : imageryAttr + '｜') + '道路・建築 © OpenStreetMap contributors｜高程 AWS Terrain Tiles｜地標為放大示意'; }
let g3d = null; const calRay = new THREE.Raycaster();
async function ensureGoogle3D() {
  if (g3d) return g3d; const key = getKey(); if (!key) throw new Error('nokey'); const base = CONFIG.TILES3D_BASE;
  const [{ TilesRenderer }, { GoogleCloudAuthPlugin }, PL, { DRACOLoader }] = await Promise.all([import(base + 'index.three.js'), import(base + 'index.core-plugins.js'), import(base + 'index.three-plugins.js'), import('three/addons/loaders/DRACOLoader.js')]);
  const tiles = new TilesRenderer(); tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }));
  tiles.registerPlugin(new PL.GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath(CONFIG.DRACO_PATH + 'gltf/') })); tiles.registerPlugin(new PL.TileCompressionPlugin()); tiles.registerPlugin(new PL.TilesFadePlugin());
  const DEG = Math.PI / 180; tiles.registerPlugin(new PL.ReorientationPlugin({ lat: CONFIG.ORIGIN.lat * DEG, lon: CONFIG.ORIGIN.lon * DEG, height: CONFIG.GEOID_M, recenter: true }));
  tiles.setCamera(camera); tiles.setResolutionFromRenderer(camera, renderer);
  const holder = new THREE.Group(); holder.scale.setScalar(1 / U); holder.add(tiles.group); holder.visible = false; scene.add(holder);
  let fails = 0; tiles.addEventListener('load-error', () => { if (++fails === 4) toast('Google 3D 圖磚載入失敗：請確認金鑰已啟用 Map Tiles API、且允許這個網址'); });
  const sea = toLocal(22.3395, 120.3455); return (g3d = { tiles, holder, calibrated: false, sea: new THREE.Vector3(sea.x, 0, sea.z), frame: 0 });
}
function calibrateG3D() { if (!g3d || g3d.calibrated) return; calRay.set(new THREE.Vector3(g3d.sea.x, 300, g3d.sea.z), new THREE.Vector3(0, -1, 0));   // 在外海往下打射線，把海面對齊 y = 0
  const h = calRay.intersectObject(g3d.tiles.group, true)[0]; if (h && Math.abs(h.point.y) < 40) { g3d.holder.position.y -= h.point.y; g3d.calibrated = true; } }
async function setG3D(on) {
  if (on) { try { await ensureGoogle3D(); } catch (e) { toast(e.message === 'nokey' ? '要先貼上 Google API 金鑰' : 'Google 3D 載入失敗：' + e.message); $('#chkG3d').checked = false; return; } }
  state.g3d = on; try { localStorage.setItem(LS_G3D, on ? '1' : ''); } catch (e) {} EXU = (on ? 1 : CONFIG.V_EXAG) / U;
  for (const p of Object.values(P)) p.mesh.visible = !on; water.visible = !on; if (buildingMesh) buildingMesh.visible = !on; if (treeMesh) treeMesh.visible = !on; if (g3d) g3d.holder.visible = on;
  for (const s of SPOTS) s.pos.y = Math.max(heightAt(s.pos.x, s.pos.z), .1) + (on ? 1 : 0);
  rebuildModels(); refresh(); updateAttr(); if (on) toast('Google 3D 實景載入中，靠近會越來越清楚（實驗性功能）');
}
$('#btnSet').onclick = e => { e.stopPropagation(); $('#settings').classList.toggle('open'); };
document.addEventListener('click', e => { if (!e.target.closest('#settings') && e.target.id !== 'btnSet') $('#settings').classList.remove('open'); });
$('#gkey').value = getKey(); $('#chkG3d').disabled = !getKey();
$('#gkeySave').onclick = () => { const v = $('#gkey').value.trim(); try { v ? localStorage.setItem(LS_KEY, v) : localStorage.removeItem(LS_KEY); } catch (e) {} $('#chkG3d').disabled = !v; toast(v ? '金鑰已存在這台裝置；重新載入衛星影像中' : '已清除金鑰'); loadImagery(); };
$('#chkG3d').onchange = e => setG3D(e.target.checked);

/* =====================================================================
 * 14. 電影模式：上下黑邊、自動運鏡逐站導覽（點一下畫面或按 Esc 結束）
 * ===================================================================== */
let cineRun = 0;
const sleep = (ms, run) => new Promise(r => { const t0 = performance.now(); (function w() { if (run !== cineRun || performance.now() - t0 >= ms) r(); else requestAnimationFrame(w); })(); });
function subtitle(a, b) { const el = $('#cineSub'); el.classList.remove('show'); setTimeout(() => { el.innerHTML = a ? `<b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ''}` : ''; if (a) el.classList.add('show'); }, 260); }
async function startCine() { if (street.on) exitStreet(true);
  if (state.cine) return stopCine(); const run = ++cineRun; state.cine = true; document.body.classList.add('cine'); closeModal(); $('#settings').classList.remove('open'); declutter.dirty = true;
  const orbit = async (t, dist, phi, sweep, ms) => { const th = cam.theta; flyTween = gsap.to({}, { duration: .01 }); await flyTo(t, dist, { phi, theta: th + sweep * .25, dur: 2.6, ease: 'power2.inOut' }); if (run !== cineRun) return;
    await new Promise(res => { flyTween = flyTo(t, dist * .9, { phi: phi + .04, theta: cam.theta + sweep, dur: ms / 1000, ease: 'none' }); flyTween.eventCallback('onComplete', () => { flyTween = null; res(); }); const chk = () => { if (run !== cineRun) res(); else if (flyTween) requestAnimationFrame(chk); }; chk(); }); };
  subtitle('小琉球', isOverview() ? '2027.1.29 – 2.3・六天行程' : `${day().md}（${day().wd}）${day().title}`);
  await orbit({ x: 0, z: 0 }, 760, 1.16, .9, 9000);
  const stops = isOverview() ? [...new Set(state.days.flatMap(d => d.stops.map(st => st.s)))].map(s => ({ s })) : day().stops;
  for (let i = 0; i < stops.length && run === cineRun; i++) { const st = stops[i], s = spotById[st.s]; if (i && stops[i - 1].s === st.s) continue;
    subtitle(`${isOverview() ? '' : i + 1 + '．'}${s.name.replace(/（.*?）/g, '')}`, [st.t, st.n].filter(Boolean).join('　') || s.intro.slice(0, 38) + '…'); setHover(s.id);
    await orbit(s.pos, s.mainland ? 120 : 88, 1.2, .7, 5200); }
  if (run === cineRun) stopCine(true);
}
function stopCine(done) { if (!state.cine) return; cineRun++; state.cine = false; document.body.classList.remove('cine'); subtitle(''); setHover(null); if (flyTween) { flyTween.kill(); flyTween = null; } declutter.dirty = true; if (done) flyToDay(); }
$('#btnCine').onclick = startCine; $('#cineExit').onclick = () => stopCine(true);

/* =====================================================================
 * 14b. 街景模式：把小人拖到地圖上 → 站在路上用第一人稱看這個 3D 世界；另可開啟官方 Google 街景（真實照片）
 * ===================================================================== */
const EYE = .3, FOV_MAP = camera.fov, FOV_STREET = 62;
const street = { on: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, node: -1, tl: null };
let placing = false, sdrag = null;
/** 螢幕座標 → 地表上的點（沿視線往前走，碰到地形或海面為止） */
function groundAt(cx, cy) { const r = canvas.getBoundingClientRect(), o = new THREE.Vector3(), d = new THREE.Vector3((cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1, .5);
  camera.updateMatrixWorld(); d.unproject(camera); o.copy(camera.position); d.sub(o).normalize(); if (d.y > -.01) return null;
  let t = 0; for (let i = 0; i < 400; i++) { const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t, h = Math.max(heightAt(px, pz), 0); if (py - h < .02) return new THREE.Vector3(px, h, pz); t += Math.max((py - h) * .6, .05); if (t > 9000) break; }
  return null; }
let roadMesh = null;
function buildRoadMesh() { const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256; const g = cv.getContext('2d');
  for (let y = 0; y < 256; y++) for (let x = 0; x < 128; x++) { const v = 80 + (hash(x, y) * 20 | 0); g.fillStyle = `rgb(${v},${v + 1},${v + 4})`; g.fillRect(x, y, 1, 1); }
  g.fillStyle = 'rgba(245,245,238,.9)'; for (const x of [3, 58, 67, 122]) g.fillRect(x, 0, 3, 256); g.fillStyle = 'rgba(244,196,64,.95)'; g.fillRect(30, 0, 3, 128);     // 左半：有中線；右半：只有邊線
  const tex = new THREE.CanvasTexture(cv); tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const pos = [], uv = [], idx = [], W = [8, 6, 4.2, 2.2], STEP = 10;
  const add = (line, c) => { const hw = W[c] / 2 / U, u0 = c < 2 ? 0 : .5, pts = []; let along = 0;
    for (let i = 0; i + 3 < line.length; i += 2) { const ax = line[i] / U, az = line[i + 1] / U, bx = line[i + 2] / U, bz = line[i + 3] / U, l = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(l * U / STEP));
      for (let k = i ? 1 : 0; k <= n; k++) pts.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); }
    if (pts.length < 2) return; const base = pos.length / 3;
    pts.forEach((q, i) => { const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; if (i) along += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]);
      const y = Math.max(heightAt(q[0], q[1]), 0) + .012; for (const sd of [-1, 1]) { const x = q[0] - dz * hw * sd, z = q[1] + dx * hw * sd; pos.push(x, Math.max(y, Math.max(heightAt(x, z), 0) + .012), z); uv.push(u0 + (sd > 0 ? .5 : 0), along * U / 12); }
      if (i) { const o = base + i * 2; idx.push(o - 2, o - 1, o, o - 1, o + 1, o); } }); };
  for (let c = 3; c >= 0; c--) { for (const l of GEO.roads[c] || []) add(l, c); for (const l of GEO.dgRoads[c] || []) add(l, c); }                   // 小路先畫，大路蓋在上面
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
  roadMesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })); roadMesh.renderOrder = 1; roadMesh.receiveShadow = true; roadMesh.frustumCulled = false; roadMesh.visible = false; scene.add(roadMesh); }
const streetNode = (x, z) => nearestNode(x, z, inRect(DG_RECT, x, z) ? 1 : 0);
function streetUI() { let best = null, bd = 45 * 45; for (const sp of SPOTS) { const d = (sp.pos.x - street.x) ** 2 + (sp.pos.z - street.z) ** 2; if (d < bd) { bd = d; best = sp; } }
  $('#stWhere').textContent = best ? best.name.replace(/（.*?）/g, '') + ' 附近' : inRect(DG_RECT, street.x, street.z) ? '東港街道' : '小琉球街道';
  const ll = toLatLon(street.x, street.z), hd = ((-street.yaw * 180 / Math.PI) % 360 + 360) % 360;          // Google 官方的 Maps URL（不需要金鑰）
  $('#stG').href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${ll.lat.toFixed(6)},${ll.lon.toFixed(6)}&heading=${hd.toFixed(0)}`; }
function enterStreet(x, z, yaw) { closeGoogleStreet(); const n = streetNode(x, z); if (n < 0 || Math.hypot(RG.x[n] - x, RG.z[n] - z) > 60) { toast('這附近沒有道路。請把小人放在小琉球或東港的路上'); return false; }
  if (state.cine) stopCine(); setPlacing(false); closeModal(); const tx = RG.x[n], tz = RG.z[n], go = () => {
    Object.assign(street, { on: true, x: tx, z: tz, y: Math.max(heightAt(tx, tz), 0) + EYE, yaw: yaw ?? cam.theta, pitch: -.04, node: n }); cam.enabled = false; cam.vel.set(0, 0, 0); cam.zoomGoal = null; cam.spin = 0;
    if (!roadMesh) buildRoadMesh(); roadMesh.visible = true; camera.fov = FOV_STREET; camera.updateProjectionMatrix(); document.body.classList.add('street'); shadowDirty = true; declutter.dirty = true; streetUI();
    if (!enterStreet.hinted) { enterStreet.hinted = true; toast(TOUCH ? '拖曳環顧四周・點一下路面往前走' : '拖曳環顧四周・點路面或按 ↑ 往前走・Esc 離開'); } };
  if (street.on) { go(); return true; }
  flyTo({ x: tx, z: tz }, 14, { phi: 1.32, dur: .9, ease: 'power2.in' }).then(go); return true; }
function exitStreet(silent) { if (!street.on) return; street.tl && street.tl.kill(); street.tl = null; street.on = false; sdrag = null; cam.enabled = true; if (roadMesh) roadMesh.visible = false; camera.fov = FOV_MAP; camera.updateProjectionMatrix(); document.body.classList.remove('street');
  cam.set({ x: street.x, z: street.z, dist: 14, theta: street.yaw, phi: 1.3 }); cam.apply(); shadowDirty = true; declutter.dirty = true;
  if (!silent) flyTo({ x: street.x, z: street.z }, 70, { phi: 1.0, dur: 1.1, ease: 'power2.out' }); }
/** 沿著一串點滑過去（像 Google 街景按箭頭） */
function streetMove(path) { street.tl && street.tl.kill(); const tl = gsap.timeline({ onComplete: () => { street.tl = null; street.node = streetNode(street.x, street.z); streetUI(); } }); let px = street.x, pz = street.z;
  path.forEach(([x, z], i) => { const l = Math.hypot(x - px, z - pz); tl.to(street, { x, z, duration: clamp(l / 9, .12, 1.6), ease: path.length === 1 ? 'power2.inOut' : i === 0 ? 'power1.in' : i === path.length - 1 ? 'power1.out' : 'none' }); px = x; pz = z; }); street.tl = tl; }
/** 往視線方向沿道路前進幾個路口節點（約 45 m） */
function streetForward(dir = 1) { const fx = -Math.sin(street.yaw) * dir, fz = -Math.cos(street.yaw) * dir, path = []; let n = streetNode(street.x, street.z), px = street.x, pz = street.z, prev = -1;
  for (let k = 0; k < 4 && n >= 0; k++) { let best = -1, bs = .25; for (const [v] of RG.adj[n]) { if (v === prev) continue; const dx = RG.x[v] - px, dz = RG.z[v] - pz, l = Math.hypot(dx, dz) || 1, sc = (dx * fx + dz * fz) / l; if (sc > bs) { bs = sc; best = v; } }
    if (best < 0) break; path.push([RG.x[best], RG.z[best]]); prev = n; n = best; px = RG.x[n]; pz = RG.z[n]; }
  if (path.length) streetMove(path); else toast('這個方向沒有路，轉個方向再試'); }
function streetClick(cx, cy) { const p = groundAt(cx, cy); if (!p) return; const d = Math.hypot(p.x - street.x, p.z - street.z); if (d > 60) { toast('太遠了，點近一點的路面'); return; }
  if (heightAt(p.x, p.z) < .05 && !(inRect(DG_RECT, p.x, p.z) && maskAt(p.x, p.z) > .5)) { toast('那裡是海，走不過去'); return; } streetMove([[p.x, p.z]]); }
function setPlacing(on) { placing = on; document.body.classList.toggle('placing', on); $('#peg').classList.toggle('on', on); if (on) toast(lsGet(LS_SIM) ? '點一下地圖上想看街景的位置（再按一次小人取消）' : '點一下地圖上的路，直接看 Google 街景（再按一次小人取消）'); }
function dropPeg(cx, cy) { const p = groundAt(cx, cy); setPlacing(false); if (!p) { toast('請把小人放在地面上'); return; } if (lsGet(LS_SIM)) enterStreet(p.x, p.z); else openGoogleStreet(p.x, p.z); }
/* 丟小人 → 直接看 Google 街景（真實照片）。只走 Google 官方管道：
 *   有金鑰且勾選嵌入 → Maps Embed API 的 streetview 模式，嵌在頁面裡（#gsv.embed）
 *   其他情況         → 官方 Maps URL（不需金鑰）開新分頁；被瀏覽器擋掉時留一張卡片讓使用者自己點 */
const LS_SIM = 'xlq3d-street-sim', LS_EMBED = 'xlq3d-street-embed', lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
const gsv = { on: false, x: 0, z: 0, t: 0 };
const nearName = (x, z) => { let best = null, bd = 45 * 45; for (const sp of SPOTS) { const d = (sp.pos.x - x) ** 2 + (sp.pos.z - z) ** 2; if (d < bd) { bd = d; best = sp; } } return best ? best.name.replace(/（.*?）/g, '') + ' 附近' : inRect(DG_RECT, x, z) ? '東港街道' : '小琉球街道'; };
function openGoogleStreet(x, z, opt = {}) { const n = streetNode(x, z); if (n < 0 || Math.hypot(RG.x[n] - x, RG.z[n] - z) > 60) { toast('這附近沒有道路。請把小人放在小琉球或東港的路上'); return false; }
  if (state.cine) stopCine(); if (street.on) exitStreet(true); const tx = RG.x[n], tz = RG.z[n], ll = toLatLon(tx, tz), hd = Math.round(((-cam.theta * 180 / Math.PI) % 360 + 360) % 360), key = opt.key ?? getKey(), embed = !!key && (opt.embed ?? lsGet(LS_EMBED) !== '0');
  const url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${ll.lat.toFixed(6)},${ll.lon.toFixed(6)}&heading=${hd}`, el = $('#gsv'), fr = $('#gsvFrame');
  Object.assign(gsv, { on: true, x: tx, z: tz }); clearTimeout(gsv.t); $('#gsvOpen').href = url; $('#gsvWhere').textContent = nearName(tx, tz); el.classList.toggle('embed', embed); el.classList.add('open'); document.body.classList.toggle('gsv', embed);
  if (embed) { fr.src = `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&location=${ll.lat.toFixed(6)},${ll.lon.toFixed(6)}&heading=${hd}&pitch=0&fov=90&language=zh-TW&region=TW`;
    $('#gsvMsg').textContent = '畫面空白或出現錯誤訊息？金鑰要啟用 Maps Embed API，或按右邊改開新分頁'; $('#gsvOpen').textContent = '新分頁開啟 ↗'; }
  else { fr.removeAttribute('src'); let w = null; try { w = window.open(url, '_blank'); if (w) w.opener = null; } catch (e) {}
    $('#gsvMsg').textContent = w ? '已在新分頁開啟 Google 街景' : '瀏覽器擋住了新分頁，請按右邊的按鈕開啟'; $('#gsvOpen').textContent = w ? '再開一次 ↗' : '開啟 Google 街景 ↗'; if (w) gsv.t = setTimeout(closeGoogleStreet, 15000); }
  return true; }
function closeGoogleStreet() { if (!gsv.on) return; gsv.on = false; clearTimeout(gsv.t); $('#gsv').classList.remove('open', 'embed'); document.body.classList.remove('gsv'); $('#gsvFrame').removeAttribute('src'); }
$('#gsvX').onclick = closeGoogleStreet; $('#gsv3d').onclick = () => { const { x, z } = gsv; closeGoogleStreet(); enterStreet(x, z); }; $('#gsvOpen').addEventListener('click', () => { if (!$('#gsv').classList.contains('embed')) { clearTimeout(gsv.t); gsv.t = setTimeout(closeGoogleStreet, 4000); } });
$('#chkSim').checked = !!lsGet(LS_SIM); $('#chkSim').onchange = e => lsSet(LS_SIM, e.target.checked ? '1' : ''); $('#chkEmbed').checked = lsGet(LS_EMBED) !== '0'; $('#chkEmbed').onchange = e => lsSet(LS_EMBED, e.target.checked ? '' : '0');
{ const peg = $('#peg'), ghost = $('#pegGhost'); let d = null;
  peg.addEventListener('pointerdown', e => { e.preventDefault(); peg.setPointerCapture(e.pointerId); d = { x: e.clientX, y: e.clientY, moved: false }; });
  peg.addEventListener('pointermove', e => { if (!d) return; if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) { d.moved = true; setPlacing(false); document.body.classList.add('pegdrag'); }
    if (d.moved) ghost.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; });
  const up = e => { if (!d) return; const moved = d.moved; d = null; document.body.classList.remove('pegdrag'); if (e.type !== 'pointerup') return;
    if (!moved) { setPlacing(!placing); return; } const el = document.elementFromPoint(e.clientX, e.clientY); if (el === canvas || (el && el.closest('.mk'))) dropPeg(e.clientX, e.clientY); else toast('把小人拖到地圖上再放開'); };
  peg.addEventListener('pointerup', up); peg.addEventListener('pointercancel', up); }
// 街景中的操作：拖曳環顧、滾輪拉近拉遠（改視角寬度）、方向鍵
canvas.addEventListener('pointerdown', e => { if (street.on) { sdrag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture?.(e.pointerId); } });
canvas.addEventListener('pointermove', e => { if (!street.on || !sdrag) return; const k = .0046 * camera.fov / FOV_STREET; street.yaw += (e.clientX - sdrag.x) * k; street.pitch = clamp(street.pitch + (e.clientY - sdrag.y) * k, -1.1, 1.15); sdrag.x = e.clientX; sdrag.y = e.clientY; });
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { if (sdrag) { sdrag = null; if (street.on) streetUI(); } });
canvas.addEventListener('wheel', e => { if (!street.on) return; e.preventDefault(); camera.fov = clamp(camera.fov + Math.sign(e.deltaY) * 4, 28, 78); camera.updateProjectionMatrix(); }, { passive: false });
addEventListener('keydown', e => { if (!street.on || /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return; const k = e.key.toLowerCase();
  if (k === 'arrowup' || k === 'w') { streetForward(1); e.preventDefault(); } else if (k === 'arrowdown' || k === 's') { streetForward(-1); e.preventDefault(); }
  else if (k === 'arrowleft' || k === 'a') { gsap.to(street, { yaw: street.yaw + .5, duration: .3, onComplete: streetUI }); e.preventDefault(); } else if (k === 'arrowright' || k === 'd') { gsap.to(street, { yaw: street.yaw - .5, duration: .3, onComplete: streetUI }); e.preventDefault(); } });
$('#stL').onclick = () => gsap.to(street, { yaw: street.yaw + Math.PI / 4, duration: .4, onComplete: streetUI }); $('#stR').onclick = () => gsap.to(street, { yaw: street.yaw - Math.PI / 4, duration: .4, onComplete: streetUI });
$('#stF').onclick = () => streetForward(1); $('#stX').onclick = () => exitStreet(); $('#stG').addEventListener('pointerdown', streetUI);

/* =====================================================================
 * 15. 後製（光暈、暗角、輕微調色）— 載入失敗或效能不足就自動關掉
 * ===================================================================== */
let composer = null, gradePass = null;
async function initPost() {
  if (MOBILE || /[?&]nopost/.test(location.search)) return;      // 網址加 ?nopost 可關掉後製（效能不足或除錯用）
  try { const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }] = await Promise.all(['EffectComposer', 'RenderPass', 'UnrealBloomPass', 'OutputPass', 'ShaderPass'].map(n => import(`three/addons/postprocessing/${n}.js`)));
    const rt = new THREE.WebGLRenderTarget(innerWidth * pixelRatio, innerHeight * pixelRatio, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(renderer, rt); c.setPixelRatio(pixelRatio); c.setSize(innerWidth, innerHeight); c.addPass(new RenderPass(scene, camera));
    // 先把壞像素（NaN／過亮）清掉，否則光暈模糊會把一個壞點擴散成整片黑
    c.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; if(!(c.r >= 0.0) || !(c.g >= 0.0) || !(c.b >= 0.0)) c = vec3(0.0); gl_FragColor = vec4(min(c, vec3(40.0)), 1.0); }` }));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .26, .75, .9)); c.addPass(new OutputPass());
    gradePass = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uCine: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uCine; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(.299, .587, .114));
          c = mix(c, c * c * (3.0 - 2.0 * c), .22 + .2 * uCine);                                  // 對比（S 曲線）
          c = mix(vec3(l), c, 1.08);                                                               // 飽和度
          c += (vec3(.012, .004, -.014) * smoothstep(.45, 1.0, l) + vec3(-.01, .004, .016) * (1.0 - smoothstep(0.0, .45, l))) * (1.0 + uCine);   // 亮部偏暖、暗部偏青
          vec2 q = vUv - .5; c *= 1.0 - dot(q, q) * (.42 + .5 * uCine);                           // 暗角
          c += (fract(sin(dot(vUv * 811.0 + uTime, vec2(12.9898, 78.233))) * 43758.5453) - .5) * (.012 + .02 * uCine);   // 底片顆粒
          gl_FragColor = vec4(c, 1.0); }` });
    c.addPass(gradePass); composer = c;
  } catch (e) { composer = null; }
}

/* =====================================================================
 * 16. 啟動與動畫迴圈
 * ===================================================================== */
const clock = new THREE.Clock(), compass = $('#compass svg'); let frame = 0, slow = 0, perfN = 0, perfT = performance.now(), fpsNow = 60, ready = false;
function loop() {
  requestAnimationFrame(loop); const dt = Math.min(clock.getDelta(), .1), t = clock.elapsedTime; frame++;
  const pxw = 2 * Math.tan(camera.fov * Math.PI / 360) / innerHeight;
  if (street.on) { const gy = Math.max(heightAt(street.x, street.z), 0); street.y += (gy + EYE - street.y) * Math.min(1, dt * 9); const cp = Math.cos(street.pitch);
    camera.position.set(street.x, street.y, street.z); camera.up.set(0, 1, 0); camera.lookAt(street.x - Math.sin(street.yaw) * cp, street.y + Math.sin(street.pitch), street.z - Math.cos(street.yaw) * cp);
    cam.target.set(street.x, gy, street.z); cam.theta = street.yaw; cam.dist = 30; camera.near = .06; camera.far = 26000; camera.updateProjectionMatrix(); camera.updateMatrixWorld(); }
  else { cam.update(dt); camera.near = clamp(cam.dist * .02, .3, 30); camera.far = 26000; camera.updateProjectionMatrix(); }
  updateRider(dt);
  skyDome.position.copy(camera.position); skyUniforms.uTime.value = t; waterMat.uniforms.uPx.value = pxw; routeU.uTime.value = t; routeU.uPx.value = pxw; routeU.uMinW.value = street.on ? .07 : .2;
  const per = Math.log2((street.on ? .07 : Math.max(routeU.uHalf.value * cam.dist * pxw, .2)) * 9); routeU.uPeriod.value = 2 ** Math.floor(per); routeU.uBlend.value = sstep(.55, 1, per - Math.floor(per));
  // 陰影範圍跟著鏡頭走：靠近時陰影更細
  // 陰影範圍跟著鏡頭走，但只有「移動超過範圍的 1/5、縮放變化超過 25%、或場景內容換了」才重算（每格重算要多花約 15 ms）
  { const sr = clamp(cam.dist * .9, 70, 800), k = shadowKey, moved = Math.hypot(cam.target.x - k.x, cam.target.z - k.z);
    if (shadowDirty || moved > k.r * .2 || sr > k.r * 1.25 || sr < k.r * .75) { shadowDirty = false; shadowKey = { x: cam.target.x, z: cam.target.z, r: sr };
      sun.target.position.copy(cam.target); sun.position.copy(cam.target).addScaledVector(SUN_DIR, 900);
      Object.assign(sun.shadow.camera, { left: -sr, right: sr, top: sr, bottom: -sr, near: 100, far: 1900 }); sun.shadow.camera.updateProjectionMatrix(); renderer.shadowMap.needsUpdate = true; } }
  // 模型大小隨距離變化：遠看是醒目的圖示，靠近縮回接近真實比例
  for (const m of scaled) { const k = m.k * clamp(camera.position.distanceTo(m.o.position) / m.far, m.min, 1); m.o.scale.setScalar(m.o.scale.x + (k - m.o.scale.x) * Math.min(1, dt * 8)); }
  for (const a of animated) {
    if (a.type === 'beam') { const b = a.o.userData.beam, ang = t * .9; b.rotation.y = ang; const wa = ang + a.o.rotation.y, dx = camera.position.x - a.o.position.x, dz = camera.position.z - a.o.position.z, l = Math.hypot(dx, dz) || 1;
      const f = Math.pow(Math.abs((Math.cos(wa) * dx - Math.sin(wa) * dz) / l), 40), fl = a.o.userData.flare; fl.scale.setScalar(3.2 + f * 11); fl.material.opacity = .45 + f * .55; }       // 光束掃到鏡頭時閃一下
    else if (a.type === 'bob') { a.o.position.y = a.y + Math.sin(t * 1.3 + a.ph) * .05; a.o.rotation.z = Math.sin(t * 1.1 + a.ph) * .025; a.o.rotation.x = Math.sin(t * .8 + a.ph * 2) * .02; }
    else if (a.type === 'turtle') { const u = t * .11 + a.ph, x = a.c.x + Math.cos(u) * a.r + Math.cos(u * 2.3 + a.ph) * a.r * .45, z = a.c.z + Math.sin(u * .83) * a.r * 1.3 + Math.sin(u * 1.9) * a.r * .3, e = .02;
      const x2 = a.c.x + Math.cos(u + e) * a.r + Math.cos((u + e) * 2.3 + a.ph) * a.r * .45, z2 = a.c.z + Math.sin((u + e) * .83) * a.r * 1.3 + Math.sin((u + e) * 1.9) * a.r * .3;
      const cyc = (t * .05 + a.ph * .37) % 1, up = sstep(.86, .92, cyc) * (1 - sstep(.96, 1, cyc)), sc = a.o.scale.x;            // 每 20 秒左右浮上來換氣
      a.o.position.set(x, (-.75 + up * .7) * sc * .8 - .02, z); a.o.rotation.set(0, Math.atan2(-(z2 - z), x2 - x), 0); a.o.rotation.z = up * .22; a.o.rotation.order = 'YZX';
      const fl = a.o.userData.fl, st = Math.sin(t * 2.1 + a.ph), st2 = Math.sin(t * 2.1 + a.ph - .9); fl[0].rotation.x = -st * .55 - .1; fl[1].rotation.x = st * .55 + .1; fl[0].rotation.y = st2 * .3; fl[1].rotation.y = -st2 * .3; fl[2].rotation.x = -st2 * .2; fl[3].rotation.x = st2 * .2;
      a.ring.position.set(x + Math.cos(a.o.rotation.y) * sc, .03, z - Math.sin(a.o.rotation.y) * sc); const rp = sstep(.9, 1, cyc) ; a.ring.scale.setScalar(sc * (.6 + rp * 2.4)); a.ring.material.opacity = up > .5 ? .5 * (1 - rp) : 0; }
    else if (a.type === 'ferry') { const u = (t * .006 + a.ph) % 1, k = u < .5 ? u * 2 : 2 - u * 2, e = clamp(k * 1.04 - .02, 0, 1), c = ferryCurve(), p = c.getPointAt(e), tg = c.getTangentAt(e), dir = u < .5 ? 1 : -1;
      a.o.position.set(p.x, .12 + Math.sin(t * 1.4 + a.ph * 9) * .04, p.z); a.o.rotation.set(Math.sin(t * 1.1) * .02, Math.atan2(-tg.z * dir, tg.x * dir), Math.sin(t * .9) * .015); a.o.children[a.o.children.length - 1].visible = e > .015 && e < .985; }
  }
  if (g3d && state.g3d) { camera.updateMatrixWorld(); g3d.tiles.setResolutionFromRenderer(camera, renderer); g3d.tiles.update(); if (++g3d.frame % 30 === 0) { calibrateG3D(); updateAttr(); } }
  for (const m of markers) m.lab.position.y = m.s.pos.y + (m.s.modelObj && !state.g3d ? m.s.h0 * m.s.modelObj.scale.x : 0) + cam.dist * .012;
  compass.style.transform = `rotate(${cam.theta}rad)`; $('#btnTilt').textContent = cam.phi > .3 ? '2D' : '3D';
  if (composer) { gradePass.uniforms.uTime.value = t; gradePass.uniforms.uCine.value += ((state.cine ? 1 : 0) - gradePass.uniforms.uCine.value) * Math.min(1, dt * 3); composer.render(dt); } else renderer.render(scene, camera);
  labelRenderer.render(scene, camera); if (frame % 4 === 0 || declutter.dirty) { declutter(); declutter.dirty = false; }
  // 效能保護：連續太慢就先關後製、再降解析度
  // 效能保護：每 2.5 秒量一次實際畫格數（顯示卡塞車時畫格時間忽快忽慢，看單格時間不準）。
  // 連續兩次低於 27 fps 就降一級：關後製 → 樹減半 → 降解析度
  perfN++; { const now = performance.now(); if (now - perfT > 2500) { fpsNow = perfN * 1000 / (now - perfT); perfN = 0; perfT = now;
    if (ready && t > 10 && !document.hidden) { slow = fpsNow < 27 ? slow + 1 : 0; if (slow >= 2) { slow = 0;
      if (composer) composer = null; else if (treeLod > .5 && treeMesh) { treeLod = .5; treeMesh.count = Math.round(treeFull * treeLod); shadowDirty = true; }
      else if (pixelRatio > 1) { pixelRatio = Math.max(1, pixelRatio - .5); renderer.setPixelRatio(pixelRatio); } } } } }
}
function resize() { togglePanel(panel.classList.contains('collapsed')); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight); if (composer) composer.setSize(innerWidth, innerHeight); markers.forEach(m => m.w = 0); declutter.dirty = true; }
addEventListener('resize', resize);

async function init() {
  document.body.classList.add('ov');
  await loadRasters();
  waterMat.uniforms.uSdf.value = sdfTex; waterMat.uniforms.uDg.value = dgTex; waterMat.uniforms.uReg.value = regTex;
  const sunk = (x, z) => inRect(IS_RECT, x, z) || inRect(DG_RECT, x, z) ? -3 : regionY(x, z);
  P.region = makePatch('region', RG_RECT, 255, 255, sunk); P.donggang = makePatch('donggang', DG_RECT, MOBILE ? 120 : 220, MOBILE ? 110 : 200, dgY);
  P.island = makePatch('island', IS_RECT, MOBILE ? 260 : 400, MOBILE ? 260 : 400, islandY, true);
  P.region.setCanvas(paintRegion(), 'vector'); P.donggang.setCanvas(paintDonggang(), 'vector'); P.island.setCanvas(paintIsland(), 'vector');
  buildGraph(); placeSpots(); buildBuildings(); buildTrees(); onIslandTexture(); rebuildModels(); renderRail(); refresh(); updateAttr();
  if (compact() || shortScreen()) togglePanel(true);
  ready = true; loop();
  const l = $('#loading'); l.style.opacity = 0; setTimeout(() => l.remove(), 900);
  flyToDay({ theta: -.5, phi: .92, dur: 3.4, ease: 'power2.inOut' });          // 開場：從高空緩緩降到全島
  initPost();
  loadImagery().then(ok => { if (!ok) toast('連不到衛星圖磚，目前顯示內建的向量地圖（道路與地形仍是真實資料）'); else { let on = false; try { on = !!localStorage.getItem(LS_G3D) && !!getKey(); } catch (e) {} if (on) { $('#chkG3d').checked = true; setG3D(true); } } });
  if (!localStorage.getItem('xlq3d-hint')) { setTimeout(() => toast(TOUCH ? '單指拖曳移動・雙指縮放／旋轉・右下角 ⟲ ⟳ 也能轉' : '左鍵拖曳移動・滾輪縮放・右鍵拖曳或右下角 ⟲ ⟳ 旋轉'), 3800); try { localStorage.setItem('xlq3d-hint', '1'); } catch (e) {} }
}
window.__xlq = { state, SPOTS, segment, cam, P, animated, renderer, scene, water, get treeMesh() { return treeMesh; }, get buildingMesh() { return buildingMesh; }, get post() { return !!composer; }, get perf() { return { fps: Math.round(fpsNow), post: !!composer, treeLod, pixelRatio }; }, set post(v) { if (!v) composer = null; }, toLocal, openModal, setDay, flyTo, startCine, stopCine, TURTLE_SPOTS, openTurtleGuide, street, enterStreet, exitStreet, streetForward, gsv, openGoogleStreet, closeGoogleStreet, get rider() { return rider; }, riderObj, get ready() { return ready; }, get g3d() { return g3d; } };
init().catch(err => { console.error(err); const m = $('#loadMsg'); if (m) m.textContent = '載入失敗：' + err.message + '（請用 http:// 開啟，不能直接點兩下開檔案）'; });
