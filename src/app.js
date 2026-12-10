/**
 * 小琉球 3D 互動旅遊手冊：主程式（場景、地形、海洋、路線、標記、UI）
 * 資料在 ./data.js（行程）、./geo.js（OSM 道路／海岸線／建築）、./photos.js（照片）；
 * 攝影機在 ./camera.js、地標模型在 ./models.js。章節編號與 CLAUDE.md 的架構說明對應。
 */
import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { CONFIG, DAY_COLORS, SPOTS, ITINERARY, TURTLE_SPOTS, TURTLE_INFO, SNORKEL, GEMS_INFO, PHOTO_GUIDE } from './data.js';
import { GEO } from './geo.js';
import { PHOTOS } from './photos.js';
import { MapCamera } from './camera.js';
import { BUILD, makeTurtle, ferryBoat, scooter } from './models.js';
import { ALBUM } from './album.js';
import { listTrips, loadDays as loadTripDays, saveDays, tripDates, parseDate, createTrip, renameTrip, deleteTrip, upsertTrip, currentTripId, setCurrentTrip, visitedOf, setVisited } from './trips.js';
import { dbAll, dbPut, dbUpdate, dbDel, dbOk, askPersist, prepPhoto, zipStore, unzip } from './store.js';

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
const validDays = d => Array.isArray(d) && d.every(x => x && Array.isArray(x.stops) && x.stops.every(st => st && spotById[st.s]));
let trip = listTrips().find(t => t.id === currentTripId()) || listTrips()[0];                     // 目前這趟旅程（trips.js）
const dayColor = i => DAY_COLORS[((i % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length];   // 天數比顏色多時循環使用
const state = { days: loadTripDays(trip, validDays), active: -1, cursor: 0, hovered: null, base: 'vector', g3d: false, cine: false };   // active -1 = 地圖總覽
function save() { saveDays(trip, state.days); }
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
const LIGHT_DIR = SUN_DIR.clone();                                  // 平行光（陰影）的方向：白天 = 太陽（太低時墊高，影子才不會無限長），晚上 = 月亮。SUN_DIR = 天空裡那顆發光體的真實方向
const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x6b6a5a, 1.45); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dc, 2.7); sun.castShadow = true; sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .04; scene.add(sun, sun.target);
const SKY_GLSL = `uniform vec3 uZen, uHor, uSun, uSunC;
  vec3 skyColor(vec3 d){ float h = max(d.y, 0.0); vec3 c = mix(uHor, uZen, pow(h, .5)); float s = max(dot(d, uSun), 0.0);
    c += uSunC * (pow(s, 1200.0) * 9.0 + pow(s, 90.0) * .32 + pow(s, 9.0) * .14); return c; }`;
const NOISE_GLSL = `float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0.0, a = .5; for(int i = 0; i < 5; i++){ s += a * ns(p); p = p * 2.03 + 11.7; a *= .5; } return s; }`;
const skyUniforms = { uZen: { value: SKY.zen }, uHor: { value: SKY.hor }, uSun: { value: SUN_DIR }, uSunC: { value: SKY.sun }, uTime: { value: 0 }, uNight: { value: 0 }, uCloudC: { value: new THREE.Color(1, .985, .96) } };   // uNight = 星星亮度（0 白天、1 深夜）
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: skyUniforms,
  vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float uTime, uNight; uniform vec3 uCloudC; varying vec3 vD; ${SKY_GLSL} ${NOISE_GLSL}
    void main(){ vec3 d = normalize(vD); vec3 c = skyColor(d);
      if(uNight > .01 && d.y > 0.0){ vec3 q = d * 150.0, id = floor(q), f = fract(q) - .5; float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);          // 星星：把方向切成小格，少數幾格亮一點
        c += vec3(.86, .92, 1.0) * step(.9935, h) * (1.0 - smoothstep(0.0, .2, length(f))) * (.65 + .35 * sin(uTime * 2.2 + h * 90.0)) * uNight * smoothstep(0.0, .14, d.y) * 1.7; }
      if(d.y > .012){ vec2 p = d.xz / (d.y + .16) * 1.25 + vec2(uTime * .0035, uTime * .0012); float n = fbm(p * 1.4), n2 = fbm(p * 3.1 + 7.0);
        float cl = smoothstep(.5, .78, n * .8 + n2 * .28) * smoothstep(.012, .2, d.y); float lit = .78 + .3 * pow(max(dot(d, uSun), 0.0), 3.0) + .12 * n2;
        c = mix(c, uCloudC * lit, cl * .82); }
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
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff }), mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true;
  if (name !== 'region') mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vXlqW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvXlqW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vXlqW;
      float xlqH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float xlqN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(xlqH(i), xlqH(i + vec2(1.0, 0.0)), f.x), mix(xlqH(i + vec2(0.0, 1.0)), xlqH(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      { float xd = length(cameraPosition - vXlqW), xk = 1.0 - smoothstep(5.0, 30.0, xd);
        if(xk > 0.0){ float xn = xlqN(vXlqW.xz * 9.0) * .55 + xlqN(vXlqW.xz * 31.0) * .3 + xlqN(vXlqW.xz * 2.2) * .15;
          diffuseColor.rgb *= max(1.0 + (xn - .5) * .34 * xk, 0.0); } }`); }; mesh.castShadow = !!shadow; mesh.name = name; scene.add(mesh);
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
    uDeep: { value: new THREE.Color(0x0a3560) }, uMid: { value: new THREE.Color(0x136a92) }, uShal: { value: new THREE.Color(0x44cfc4) }, uPx: { value: .001 }, uClear: { value: 1 }, uLit: { value: 1 } },
  vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform float uTime, uPx, uClear, uLit; uniform sampler2D uSdf, uDg, uReg; uniform vec3 uFogC, uDeep, uMid, uShal; uniform vec2 uFog; uniform vec4 uG, uIs, uDgR, uRgR; varying vec3 vW;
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
      body = max(body + vec3(.02, .07, .06) * clamp((gr.x * .8 + gr.y * .6) * 2.0, -.35, 1.0), vec3(0.0)) * uLit;                       // 波峰透光
      float fr = .02 + .98 * pow(1.0 - max(dot(N, V), 0.0), 5.0); vec3 R = reflect(-V, N); R.y = abs(R.y);
      vec3 col = mix(body, skyColor(R), fr * .9);
      float sd = max(dot(R, uSun), 0.0), spark = pow(sd, 420.0) * 7.0 * (1.0 - smoothstep(.25, 1.6, lod)) + pow(sd, 48.0) * mix(.26, .09, smoothstep(.4, 3.0, lod)); col += uSunC * spark;
      // 岸邊浪花：貼著海岸的白沫＋一道道往岸上推的浪
      float foam = 0.0;
      if(sea < 9.0 && sea > -.2){ float n1 = ns(vW.xz * 1.9 + uTime * .12), n2 = ns(vW.xz * .32 - uTime * .05);
        foam = (1.0 - smoothstep(.1, 1.5, sea + (n1 - .5) * 1.5 + sin(uTime * .9 + n2 * 9.0) * .35)) * (.55 + .45 * n1);
        float ln = sin(sea * 2.4 - uTime * 1.25 + n2 * 7.0); foam += smoothstep(.78, 1.0, ln) * (1.0 - smoothstep(1.2, 8.0, sea)) * smoothstep(.25, .6, n1) * .7; foam = clamp(foam, 0.0, 1.0); }
      col = mix(col, vec3(mix(uLit, 1.0, .1)), foam * .9);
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

/* ---------- 4-7 時間與光線：依日期與時間算出真實的太陽方位，天空、海面、燈光跟著換 ---------- */
const TZ = 8, D2R = Math.PI / 180;
/** 太陽位置（NOAA 的近似公式，日出日落大約準到 1–2 分鐘）。date = 當地日期，h = 當地時間（小時，可帶小數）
 *  回傳 el 仰角、az 方位角（度；北 = 0、順時針）、rise／set 日出日落（小時） */
function solar(date, h) {
  const N = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - new Date(date.getFullYear(), 0, 1)) / 864e5) + 1, g = 2 * Math.PI / 365 * (N - 1 + (h - 12) / 24);
  const eq = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const dec = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
  const lat = CONFIG.ORIGIN.lat * D2R, lon = CONFIG.ORIGIN.lon, ha = ((h * 60 + eq + 4 * lon - 60 * TZ) / 4 - 180) * D2R;
  const el = Math.asin(clamp(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha), -1, 1)), az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI;
  const h0 = Math.acos(clamp((Math.cos(90.833 * D2R) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec)), -1, 1)) / D2R, noon = (720 - 4 * lon - eq) / 60 + TZ;
  return { el: el / D2R, az: ((az / D2R) % 360 + 360) % 360, rise: noon - h0 / 15, set: noon + h0 / 15 };
}
// 太陽仰角（度）→ 天頂、地平線、日／月圓盤、平行光顏色與強度、環境光（天、地、強度）、海面亮度、雲、星星。中間用線性內插
const TOD_KEYS = [
  { el: -18, zen: 0x040916, hor: 0x0c1a33, disc: 0x93a6cf, light: 0x8fa8d8, li: .36, hs: 0x5d74a8, hg: 0x0b0f1a, hi: .34, sea: .16, cloud: 0x1a2740, star: 1 },
  { el: -9, zen: 0x091638, hor: 0x1d2748, disc: 0x93a6cf, light: 0x8fa8d8, li: .3, hs: 0x6378a8, hg: 0x11131c, hi: .38, sea: .19, cloud: 0x252d49, star: .9 },
  { el: -5, zen: 0x14306a, hor: 0x8a5a66, disc: 0x000000, light: 0xb89aa8, li: 0, hs: 0x8a8cb4, hg: 0x25222a, hi: .52, sea: .3, cloud: 0x7a5560, star: .4 },
  { el: -2, zen: 0x1e3f7e, hor: 0xe8855a, disc: 0xff7a3c, light: 0xff9460, li: .1, hs: 0xb9a5bd, hg: 0x3c3230, hi: .74, sea: .48, cloud: 0xd87f6a, star: .1 },
  { el: 2, zen: 0x2a5aa6, hor: 0xf6b07a, disc: 0xffa860, light: 0xffa468, li: 1.5, hs: 0xdccfd8, hg: 0x574c42, hi: 1.0, sea: .72, cloud: 0xffc9a0, star: 0 },
  { el: 9, zen: 0x2a63b6, hor: 0xe9d3b4, disc: 0xffd9a8, light: 0xffd2a0, li: 2.3, hs: 0xe6e6ee, hg: 0x655d50, hi: 1.3, sea: .93, cloud: 0xffeedd, star: 0 },
  { el: 24, zen: 0x2567be, hor: 0xc9dfee, disc: 0xfff0d2, light: 0xfff2dc, li: 2.7, hs: 0xeaf4ff, hg: 0x6b6a5a, hi: 1.45, sea: 1, cloud: 0xfffbf5, star: 0 } ];
const dirOf = (el, az, out) => out.set(Math.cos(el * D2R) * Math.sin(az * D2R), Math.sin(el * D2R), -Math.cos(el * D2R) * Math.cos(az * D2R));     // 場景座標：x 東、z 南
const MOON_DIR = dirOf(52, 125, new THREE.Vector3()), _ca = new THREE.Color(), _cb = new THREE.Color();      // 月亮只是示意（固定在東南方高空），不是真實月相與位置
const LS_TOD = 'xlq3d-sun-follow';
const tod = { h: 10.5, date: parseDate(trip.start), follow: (() => { try { return localStorage.getItem(LS_TOD) !== 'off'; } catch (e) { return true; } })(), play: false, tw: null, saved: null, el: 45, az: 150, rise: 6.6, set: 17.7, shadowDir: new THREE.Vector3() };
function applyTime() {
  const s = solar(tod.date, tod.h), K = TOD_KEYS; Object.assign(tod, { el: s.el, az: s.az, rise: s.rise, set: s.set });
  let i = 0; while (i < K.length - 2 && s.el > K[i + 1].el) i++; const a = K[i], b = K[i + 1], f = clamp((s.el - a.el) / (b.el - a.el), 0, 1), num = k => a[k] + (b[k] - a[k]) * f, col = (out, k) => out.lerpColors(_ca.setHex(a[k]), _cb.setHex(b[k]), f);
  col(SKY.zen, 'zen'); col(SKY.hor, 'hor'); col(SKY.sun, 'disc'); col(skyUniforms.uCloudC.value, 'cloud'); scene.fog.color.copy(SKY.hor);
  col(sun.color, 'light'); sun.intensity = num('li'); col(hemi.color, 'hs'); col(hemi.groundColor, 'hg'); hemi.intensity = num('hi'); waterMat.uniforms.uLit.value = num('sea'); skyUniforms.uNight.value = num('star'); if (lampPts) { lampPts.visible = skyUniforms.uNight.value > .02; lampPts.material.uniforms.uScale.value = renderer.domElement.height * .8; }
  if (s.el < -5) { SUN_DIR.copy(MOON_DIR); LIGHT_DIR.copy(MOON_DIR); } else { dirOf(s.el, s.az, SUN_DIR); dirOf(Math.max(s.el, 9), s.az, LIGHT_DIR); }
  if (LIGHT_DIR.angleTo(tod.shadowDir) > .02) { tod.shadowDir.copy(LIGHT_DIR); shadowDirty = true; }
}
const hhmm = h => { const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const phaseName = () => tod.el < -6 ? '夜晚' : tod.el < -.8 ? (tod.h < 12 ? '破曉' : '黃昏') : tod.el < 9 ? (tod.h < 12 ? '日出・晨光' : '夕陽・金黃時刻') : '白天';
function updateTimeUI() { const t = hhmm(tod.h); $('#btnTimeT').textContent = t; $('#btnTime').classList.toggle('night', tod.el < -1); $('#tbNow').textContent = t; $('#tbPhase').textContent = phaseName();
  const r = $('#tbRange'); if (document.activeElement !== r) r.value = tod.h; $('#tbPlay').classList.toggle('on', tod.play); $('#tbPlay').textContent = tod.play ? '■ 停止' : '▶ 快轉一天';
  $('#tbSun').textContent = `${tod.date.getMonth() + 1}/${tod.date.getDate()} 小琉球：日出約 ${hhmm(tod.rise)}・日落約 ${hhmm(tod.set)}（用經緯度算的；月亮只是示意）`; }
/** 把場景時間換成 h 點（dur 秒內漸變；0 = 立刻） */
function setTime(h, dur = 1.2) { tod.tw && tod.tw.kill(); tod.tw = null; h = ((h % 24) + 24) % 24;
  if (!dur || !window.gsap) { tod.h = h; applyTime(); updateTimeUI(); return; }
  tod.tw = gsap.to(tod, { h, duration: dur, ease: 'power2.inOut', onUpdate: () => { applyTime(); updateTimeUI(); }, onComplete: () => { tod.tw = null; } }); }
const stopHour = st => { const m = /(\d{1,2})[:：](\d{2})/.exec((st && st.t) || ''); return m ? +m[1] + m[2] / 60 : null; };
/** 行程 → 光線：換到某一天、點某一站時，日期與時間跟著換（可在「時間與光線」關掉） */
function sunFollow(st, di, tell) { const d0 = parseDate(trip.start), date = di != null && di >= 0 ? new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + di) : d0, changed = +date !== +tod.date; tod.date = date;
  if (!tod.follow || tod.play) { if (changed) { applyTime(); updateTimeUI(); } return; }
  const h = st ? stopHour(st) : 10.5; if (h == null) { if (changed) { applyTime(); updateTimeUI(); } return; }
  if (tell && Math.abs(h - tod.h) > 1.5 && !sunFollow.told) { sunFollow.told = true; toast(`光線換成這一站的時間（${hhmm(h)}）。右下角的太陽按鈕可以自己調，也可以關掉這個功能`); }
  setTime(h); }
{ const box = $('#timeBox'), btn = $('#btnTime'), place = () => { const r = btn.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight; box.style.left = clamp(r.left - w - 10, 10, innerWidth - w - 10) + 'px'; box.style.top = clamp(r.top + r.height / 2 - hgt / 2, 10, innerHeight - hgt - 10) + 'px'; };
  btn.onclick = () => { const on = !box.classList.contains('open'); box.classList.toggle('open', on); if (on) { $('#tbFollow').checked = tod.follow; updateTimeUI(); place(); } };
  $('#tbX').onclick = () => box.classList.remove('open'); addEventListener('resize', () => { if (box.classList.contains('open')) place(); });
  $('#tbRange').oninput = e => { tod.play = false; setTime(+e.target.value, 0); };
  $('#tbPlay').onclick = () => { tod.tw && tod.tw.kill(); tod.play = !tod.play; updateTimeUI(); };
  box.querySelectorAll('.tp button').forEach(b => b.onclick = () => { tod.play = false; const k = b.dataset.h; setTime(k === 'rise' ? tod.rise + .2 : k === 'set' ? tod.set - .45 : +k, 1.6); });
  $('#tbFollow').onchange = e => { tod.follow = e.target.checked; try { localStorage.setItem(LS_TOD, tod.follow ? 'on' : 'off'); } catch (err) {} }; }

/* ---------- 4-5 建築（OSM 輪廓擠出；屋頂直接貼衛星影像）、樹木（依影像綠色程度撒點） ---------- */
let buildingMesh = null, treeMesh = null, treeFull = 0, treeLod = 1, tankMesh = null, lampPts = null;
// 牆面色調：前面的（白、米）最常見，越後面越少（hash 取 1.7 次方 → 偏向前面）
const WALL_TINTS = [[1, 1, 1], [1, .97, .9], [.95, .96, .98], [1, .94, .84], [.9, .9, .9], [.99, .9, .87], [.88, .95, .93], [.86, .92, .98], [.94, .8, .72]], roofSpots = [];
function buildBuildings() {
  const pos = [], uv = [], col = [], nor = [], idx = [], aw = [], r = IS_RECT, FH = 3.3 * EXU; let n = 0;
  const push = (x, y, z, c, nx, ny, nz, wu = 0, wv = 0, wall = 0, t = WALL_TINTS[0]) => { aw.push(wu, wv, wall); pos.push(x, y, z); uv.push((x - r.x0) / r.w, 1 - (z - r.z0) / r.d); col.push(c * t[0], c * t[1], c * t[2]); nor.push(nx, ny, nz); return n++; };
  roofSpots.length = 0;
  const own = SPOTS.filter(s => !s.mainland && s.raw && !s.gem).map(s => s.raw), inPoly = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
  GEO.buildings.forEach((b, bi) => { const pts = []; for (let i = 1; i < b.length; i += 2) pts.push(new THREE.Vector2(b[i] / U, b[i + 1] / U)); if (pts.length < 3) return;
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    if (own.some(o => (o.x - cx) ** 2 + (o.z - cz) ** 2 < 2.6 || inPoly(pts, o.x, o.z))) return;          // 這一棟就是景點本身（廟、旅宿…）→ 交給雕刻模型
    let lo = 1e9, hi = -1e9; for (const p of pts) { const y = heightAt(p.x, p.y); lo = Math.min(lo, y); hi = Math.max(hi, y); } if (lo < .05) return;
    const floors = b[0] || 1 + Math.floor(hash(bi, 3) * 2.6), top = hi + floors * FH, base = lo - .3, vb = floors - (top - base) / FH;
    let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length]; area += a.x * c.y - c.x * a.y; } const sgn = area > 0 ? 1 : -1, tint = WALL_TINTS[Math.floor(hash(bi, 7) ** 1.7 * WALL_TINTS.length)];
    if (Math.abs(area) > .9 && hash(bi, 11) < .58) { const k = Math.floor(hash(bi, 12) * pts.length), tx = cx + (pts[k].x - cx) * .42, tz = cz + (pts[k].y - cz) * .42; if (inPoly(pts, tx, tz)) roofSpots.push(tx, top, tz, hash(bi, 13)); }
    for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length], dx = c.x - a.x, dz = c.y - a.y, L = Math.hypot(dx, dz) || 1, nx = dz / L * sgn, nz = -dx / L * sgn;
      const bays = Math.max(1, Math.round(L / .36)), wl = L > .3 ? 1 + hash(bi, i) * .4 : 2;      // 每 3.6 m 一個開間；太窄的牆面不開窗
      const v0 = push(a.x, base, a.y, .7, nx, 0, nz, 0, vb, wl, tint), v1 = push(c.x, base, c.y, .7, nx, 0, nz, bays, vb, wl, tint), v2 = push(c.x, top, c.y, 1.12, nx, 0, nz, bays, floors, wl, tint), v3 = push(a.x, top, a.y, 1.12, nx, 0, nz, 0, floors, wl, tint);
      sgn > 0 ? idx.push(v0, v2, v1, v0, v3, v2) : idx.push(v0, v1, v2, v0, v2, v3); }
    const s0 = n; for (const p of pts) push(p.x, top, p.y, 1.04, 0, 1, 0);
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) { const [a, c, d] = f.map(k => pts[k]), up = (c.x - a.x) * (d.y - a.y) - (c.y - a.y) * (d.x - a.x) < 0; up ? idx.push(s0 + f[0], s0 + f[1], s0 + f[2]) : idx.push(s0 + f[0], s0 + f[2], s0 + f[1]); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aW', new THREE.Float32BufferAttribute(aw, 3)); g.setIndex(idx);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  // 屋頂用衛星影像；牆面改成偏暖的灰白粉刷＋一格一格的窗戶（遠看時窗戶淡掉，避免閃爍）
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aW; varying vec3 vWl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWl = aW;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWl; uniform float uNight;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += xlqGlow;').replace('#include <map_fragment>', `#include <map_fragment>
      vec3 xlqGlow = vec3(0.0);
      if(vWl.z > .5){ vec3 base = diffuseColor.rgb; float l = dot(base, vec3(.3, .5, .2));
        vec3 tn = vColor / max(max(vColor.r, max(vColor.g, vColor.b)), .001);                                   // 這一棟的牆面色調（白、米、淺灰、淡黃、淡粉、淡綠、磚紅…）
        diffuseColor.rgb = mix(base, mix(vec3(.80, .77, .72), vec3(.93, .91, .87), smoothstep(.2, .7, l)) * tn * 1.04, .7);
        if(vWl.z < 1.5){ vec2 c = fract(vWl.xy); float fw = max(fwidth(vWl.x), fwidth(vWl.y));
          float win = smoothstep(.2, .2 + fw, c.x) * (1.0 - smoothstep(.8 - fw, .8, c.x)) * smoothstep(.28, .28 + fw, c.y) * (1.0 - smoothstep(.78 - fw, .78, c.y));
          float lit = step(.82, fract(sin(dot(floor(vWl.xy) + fract(vWl.z) * 57.0, vec2(12.99, 78.23))) * 43758.5));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.13, .19, .27), vec3(.36, .46, .55), lit), win * (1.0 - smoothstep(.22, .5, fw)) * .85);
          diffuseColor.rgb *= 1.0 - .1 * smoothstep(.93, 1.0, c.y) * (1.0 - smoothstep(.22, .5, fw));
          float on = step(.52, fract(sin(dot(floor(vWl.xy) + fract(vWl.z) * 91.0, vec2(41.3, 17.7))) * 9631.7));                         // 晚上大約一半的窗戶亮著；遠看時糊成一片微光
          xlqGlow = vec3(1.0, .72, .4) * uNight * mix(win * on * 1.5, .16, smoothstep(.22, .5, fw)); } }`); sh.uniforms.uNight = skyUniforms.uNight; };
  buildingMesh = new THREE.Mesh(g, mat); buildingMesh.castShadow = buildingMesh.receiveShadow = true; scene.add(buildingMesh);
}
// 屋頂不鏽鋼水塔（台灣屋頂的招牌）＋主要道路的路燈（天黑才亮）。兩個都是「讓場景像有人住」的細節，數量依 OSM 建築與道路而定
function buildDetails() {
  const nT = roofSpots.length / 4, step = MOBILE ? 2 : 1;
  if (nT) { const body = new THREE.CylinderGeometry(.052, .052, .15, 10), cap = new THREE.ConeGeometry(.054, .028, 10), legs = new THREE.CylinderGeometry(.04, .046, .06, 4, 1, true);
    body.translate(0, .135, 0); cap.translate(0, .224, 0); legs.translate(0, .03, 0);
    const parts = [body, cap, legs], pos = [], nor = [], idx = []; let o = 0;
    for (const g of parts) { const gp = g.attributes.position, gn = g.attributes.normal; for (let i = 0; i < gp.count; i++) { pos.push(gp.getX(i), gp.getY(i), gp.getZ(i)); nor.push(gn.getX(i), gn.getY(i), gn.getZ(i)); } for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + o); o += gp.count; g.dispose(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
    tankMesh = new THREE.InstancedMesh(g, new THREE.MeshPhongMaterial({ color: 0xc9d2d8, specular: 0xffffff, shininess: 70, side: THREE.DoubleSide }), Math.ceil(nT / step));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3(), V_UP = new THREE.Vector3(0, 1, 0); let k = 0;
    for (let i = 0; i < nT; i += step) { const h = roofSpots[i * 4 + 3], f = .85 + h * .5; q.setFromAxisAngle(V_UP, h * 6.28); sc.set(f * 1.3, f * EXU * U / 1.5, f * 1.3); v.set(roofSpots[i * 4], roofSpots[i * 4 + 1], roofSpots[i * 4 + 2]); tankMesh.setMatrixAt(k++, m.compose(v, q, sc)); }
    tankMesh.count = k; tankMesh.castShadow = !MOBILE; tankMesh.frustumCulled = false; scene.add(tankMesh); }
  const lp = [], gap = 4.5;                                              // 每 45 m 一盞，左右交錯
  const walk = (l, land) => { let acc = gap * .5, side = 1; for (let i = 0; i + 3 < l.length; i += 2) { const ax = l[i] / U, az = l[i + 1] / U, bx = l[i + 2] / U, bz = l[i + 3] / U, L = Math.hypot(bx - ax, bz - az); if (L < 1e-4) continue;
      while (acc < L) { const t = acc / L, x = ax + (bx - ax) * t - (bz - az) / L * .42 * side, z = az + (bz - az) * t + (bx - ax) / L * .42 * side, y = heightAt(x, z); if (y > .02) lp.push(x, y + .62, z); side = -side; acc += gap; } acc -= L; } };
  for (let c = 0; c < 2; c++) for (const l of GEO.roads[c] || []) walk(l, 0);
  for (const l of GEO.dgRoads[0] || []) walk(l, 1);
  if (lp.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    lampPts = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uNight: skyUniforms.uNight, uScale: { value: 300 } },
      vertexShader: `uniform float uScale; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(uScale / max(-mv.z, .001), 2.0, 26.0); }`,
      fragmentShader: `uniform float uNight; void main(){ float d = length(gl_PointCoord - .5) * 2.0; float a = max(1.0 - d, 0.0); a = a * a * (1.0 + 2.5 * max(1.0 - d * 3.0, 0.0)); gl_FragColor = vec4(vec3(1.0, .76, .42) * a * uNight * 1.25, a * uNight); }` }));
    lampPts.frustumCulled = false; lampPts.renderOrder = 3; lampPts.visible = false; scene.add(lampPts); }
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
  const m = new THREE.Mesh(g, routeMats[di % routeMats.length]); m.frustumCulled = false; m.renderOrder = 3 + di * .01; routeGroup.add(m); } }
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
  for (const s of SPOTS) { s.hid = !!s.gem && !state.gems && !used.has(s.id); if (s.hid) continue; const it = info.get(s.id), el = document.createElement('div'); let prio;
    if (it) { const badges = isOverview() ? [...new Set(it.map(x => x.di))].map(k => `<span class="n" style="background:${dayColor(k)}">${esc(state.days[k].md)}</span>`).join('') : `<span class="n" style="background:${dayColor(it[0].di)}">${it.map(x => x.n).join('·')}</span>`;
      el.className = 'mk'; el.innerHTML = `<div class="b">${badges}<span class="t">${esc(s.name.replace(/（.*?）/g, ''))}</span></div><i class="stem"></i>`; prio = 100 - it[0].n - it[0].di * .1; }
    else if (s.gem) { el.className = 'mk dot gem'; el.innerHTML = `<div class="b"><span class="n">★</span><span class="t">${esc(s.name.replace(/（.*?）/g, ''))}</span></div><i class="stem"></i>`; prio = 60; }
    else { el.className = 'mk dot' + (!used.has(s.id) ? ' cand' : ''); el.innerHTML = `<div class="b"><span class="n"></span><span class="t">${esc(s.name.replace(/（.*?）/g, ''))}</span></div><i class="stem"></i>`; prio = used.has(s.id) ? 20 : 10; }
    if (isVisited(s.id)) el.classList.add('vis');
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
  $('#rail').innerHTML = `<button class="ri map${isOverview() && !state.gems ? ' active' : ''}" data-i="-1" aria-label="地圖總覽"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg><b style="font-size:13px">地圖</b><small>總覽</small></button><div class="rsep"></div>`
    + state.days.map((d, i) => `<button class="ri${i === state.active ? ' active' : ''}" data-i="${i}" aria-label="${esc(d.md)}"><i style="background:${dayColor(i)}"></i><b>${esc(d.md)}</b><small>${esc(d.wd)}</small></button>`).join('')
    + `<div class="rsep"></div><button class="ri x${state.gems ? ' active' : ''}" data-x="gems" aria-label="私房景點"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8Z"/></svg><b style="font-size:13px">私房</b><small>景點</small></button>
      <button class="ri x" data-x="photo" aria-label="拍照指南"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8h3.2l1.5-2.2h6.6L16.8 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.2" r="3.4"/></svg><b style="font-size:13px">拍照</b><small>指南</small></button>`;
  $('#rail').querySelectorAll('.ri[data-i]').forEach(b => b.onclick = () => setDay(+b.dataset.i));
  $('#rail').querySelector('[data-x=gems]').onclick = () => setGems(); $('#rail').querySelector('[data-x=photo]').onclick = () => openPhotoGuide();
}
function renderStats() {
  if (state.gems) { const g = SPOTS.filter(x => x.gem), used = usedAnywhere(); $('#stats').innerHTML = `<span>小琉球<br><b>${g.filter(x => !x.mainland).length} 處</b></span><span>東港<br><b>${g.filter(x => x.mainland).length} 處</b></span><span>已排進行程<br><b>${g.filter(x => used.has(x.id)).length} 處</b></span>`; return; }
  if (isOverview()) { let km = 0, mkm = 0, f = 0, n = 0; state.days.forEach(d => { const s = dayStats(d); km += s.km; mkm += s.mkm; f += s.f; n += d.stops.length; });
    $('#stats').innerHTML = `<span>島上騎乘<br><b>${km.toFixed(1)} km</b></span><span>東港移動<br><b>${mkm.toFixed(1)} km</b></span><span>總站數<br><b>${n}</b></span><span>交通船<br><b>${f} 趟</b></span>` + (() => { const all = usedAnywhere(), v = [...all].filter(isVisited).length; return v ? `<span>已到訪<br><b>${v} / ${all.size}</b></span>` : ''; })(); return; }
  const s = dayStats(day()), min = Math.round(s.km / CONFIG.SCOOTER_KMH * 60);
  $('#stats').innerHTML = (s.km > 0 ? `<span>島上騎乘<br><b>${s.km.toFixed(1)} km</b></span><span>約<br><b>${min} 分鐘</b></span>` : '') + (s.mkm > 0 ? `<span>東港移動<br><b>${s.mkm.toFixed(1)} km</b></span>` : '') + (s.f ? `<span>交通船<br><b>${s.f} 趟</b></span>` : '');
}
let drag = null;
// 「附近的景點」哪一天會到：依目前的行程算（使用者可能改過順序）
const nearText = s => { const q = s.near && spotById[s.near]; if (!q) return ''; const ds = state.days.filter(d => d.stops.some(st => st.s === q.id)).map(d => d.md); return `在「${q.name.replace(/（.*?）/g, '')}」附近${ds.length ? `・${ds.join('、')} 會到那裡` : ''}`; };
function renderGems() { const used = usedAnywhere(), all = SPOTS.filter(x => x.gem);
  $('#optRow').style.display = 'none'; $('#dayTitle').classList.remove('edit'); $('#dayTitle').textContent = `私房・彩蛋景點｜${all.length} 處`; $('#dayDate').textContent = `${GEMS_INFO.checked} 查證・每一處都附來源`; $('#stopList').innerHTML = '';
  const card = g => { const ds = state.days.map((d, i) => d.stops.some(st => st.s === g.id) ? i : -1).filter(i => i >= 0);
    return `<button class="dcard gem" data-id="${g.id}"><i></i><span><b>${esc(g.name)}</b>${ds.map(i => `<em style="background:${dayColor(i)}">${esc(state.days[i].md)}</em>`).join('')}<br><span class="t">${esc(g.tags.join('・'))}・${esc(g.stay.replace(/（.*?）/g, ''))}</span>${nearText(g) ? `<br><span class="k">${esc(nearText(g))}</span>` : ''}<br><span class="cf">可信度：${esc(g.conf)}</span></span></button>`; };
  $('#dayCards').innerHTML = `<div class="sec">小琉球</div>${all.filter(g => !g.mainland).map(card).join('')}<div class="sec">東港</div>${all.filter(g => g.mainland).map(card).join('')}
    <div class="sec">查過但沒有放進來的</div><ul class="gskip">${GEMS_INFO.skipped.map(x => `<li><b>${esc(x.t)}</b>：${esc(x.why)}</li>`).join('')}</ul>`;
  $('#dayCards').querySelectorAll('.dcard').forEach(b => { b.onclick = () => selectSpot(b.dataset.id, true); b.onmouseenter = () => setHover(b.dataset.id); b.onmouseleave = () => setHover(null); });
  $('#tip').textContent = GEMS_INFO.note; $('#legend').innerHTML = `<i class="gst">★</i>私房景點（還沒排進行程）<br>` + state.days.map((d, i) => `<i style="background:${dayColor(i)}"></i>${esc(d.md)} ${esc(d.title.split('→')[0])}`).join('<br>'); $('#pool').innerHTML = '';
}
function setGems() { state.gems = true; state.active = -1; state.cursor = 0; sunFollow(null, -1); document.body.classList.add('ov', 'gems'); renderRail(); refresh(); closeModal(); togglePanel(false);
  flyToPoints(SPOTS.filter(x => x.gem && !x.mainland).map(x => x.pos), { theta: -.5, phi: .8 }); }
function addToDay(id, di) { const d = state.days[di], nm = spotById[id].name.replace(/（.*?）/g, ''); if (d.stops.some(st => st.s === id)) { toast(`${d.md} 已經有「${nm}」了`); return; }
  d.stops.push({ s: id, t: '（自訂時間）', n: '新加入的景點' }); refresh(); if (modalSpot === id) openModal(id); toast(`已把「${nm}」加到 ${d.md} 的最後一站；點左側 ${d.md} 可以調整順序`); }
function renderPanel() {
  if (state.gems) return renderGems();
  const ov = isOverview(); $('#optRow').style.display = ov ? 'none' : 'flex'; $('#optReset').style.display = trip.builtin ? '' : 'none'; $('#dayTitle').classList.toggle('edit', !ov && !trip.builtin);
  if (ov) { $('#dayTitle').textContent = `地圖總覽｜${state.days.length} 天行程`; $('#dayDate').textContent = `${tripDates(trip, state.days).short}・每天一個顏色`;
    $('#stopList').innerHTML = ''; $('#dayCards').innerHTML = state.days.map((d, i) => { const s = dayStats(d); return `<button class="dcard" data-i="${i}"><i style="background:${dayColor(i)}"></i><span><b>${esc(d.md)}（${esc(d.wd.slice(1))}）</b><span class="t">${esc(d.title)}</span><br><span class="k">${d.stops.length} 站${s.km > 0 ? `・島上 ${s.km.toFixed(1)} km` : ''}${s.mkm > 0 ? `・東港 ${s.mkm.toFixed(1)} km` : ''}${s.f ? '・搭船' : ''}</span></span></button>`; }).join('');
    $('#dayCards').querySelectorAll('.dcard').forEach(b => b.onclick = () => setDay(+b.dataset.i));
    $('#tip').textContent = '點左側日期或上面的卡片，進入當天行程。路線走的是 OpenStreetMap 的真實道路；地標模型是放大的示意造型，靠近會縮回接近真實大小。標註「估計」的座標請以 Google 地圖確認。';
    $('#legend').innerHTML = state.days.map((d, i) => `<i style="background:${dayColor(i)}"></i>${esc(d.md)} ${esc(d.title.split('→')[0])}`).join('<br>');
  } else {
    const d = day(), n = d.stops.length; $('#dayCards').innerHTML = '';
    $('#dayTitle').textContent = `${d.md}｜${d.title}`; $('#dayDate').textContent = `${d.wd}・${n} 站`;
    const ul = $('#stopList');
    ul.innerHTML = d.stops.map((st, i) => { const s = spotById[st.s]; return `<li class="stop${i === state.cursor ? ' cursor' : ''}" data-i="${i}"><span class="handle" aria-label="拖曳排序">⋮⋮</span><span class="badge${isVisited(st.s) ? ' vis' : ''}" style="background:${dayColor(state.active)}">${i + 1}</span>
      <div class="info"><div class="time">${esc(st.t)}</div><div class="name">${esc(s.name)}${album.bySpot.has(st.s) ? `<span class="pn" title="我們拍的照片">${album.bySpot.get(st.s).length} 張</span>` : ''}</div><div class="note">${esc(st.n)}</div>
        <div class="sa"><button data-a="edit">改時間／備註</button><button data-a="del">移除這一站</button></div></div>
      <div class="ctrl"><button data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="上移">▲</button><button data-a="down" ${i === n - 1 ? 'disabled' : ''} aria-label="下移">▼</button></div></li>`; }).join('') || '<li class="empty">這一天還沒有行程。<br>點下面的候選景點或地圖上的圖釘，再按「加入今天」。</li>';
    ul.querySelectorAll('.stop').forEach(li => { const i = +li.dataset.i, st = d.stops[i];
      li.querySelector('.info').onclick = e => { if (e.target.closest('.sa, .ed')) return; state.cursor = i; renderPanel(); selectSpot(st.s, true); };
      li.querySelector('[data-a=del]').onclick = () => { d.stops.splice(i, 1); state.cursor = clamp(state.cursor, 0, Math.max(d.stops.length - 1, 0)); refresh(); toast(`已從 ${d.md} 移除「${spotById[st.s].name}」${trip.builtin ? '（按「還原」可回到原本的行程）' : ''}`); };
      li.querySelector('[data-a=edit]').onclick = () => { const info = li.querySelector('.info'); info.innerHTML = `<div class="ed"><input class="et" value="${esc(st.t)}" placeholder="時間，例如 14:30～15:00" aria-label="時間"><input class="en" value="${esc(st.n)}" placeholder="備註" aria-label="備註"><button class="ok">完成</button></div>`;
        const done = () => { st.t = info.querySelector('.et').value.trim(); st.n = info.querySelector('.en').value.trim(); refresh(); }; info.querySelector('.ok').onclick = done; info.querySelectorAll('input').forEach(x => x.onkeydown = ev => { if (ev.key === 'Enter') done(); ev.stopPropagation(); }); info.querySelector('.et').focus(); };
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
    $('#legend').innerHTML = `<i style="background:${dayColor(state.active)}"></i>${esc(d.md)} 路線（箭頭＝前進方向）<br><i class="dash" style="color:${dayColor(state.active)}"></i>交通船航線<br><i class="dotl"></i>還沒排的候選景點`;
  }
  const used = usedAnywhere(), pool = SPOTS.filter(s => !used.has(s.id) && !s.gem && (!s.mainland || !trip.builtin));
  $('#pool').innerHTML = pool.length ? pool.map(s => { const par = s.partOf && SPOTS.find(q => q.id === s.partOf), on = par && state.days.some(d => d.stops.some(st => st.s === par.id));          // 其實在已排景點的範圍內 → 標出來，免得以為沒去到
    return `<button class="chip${on ? ' part' : ''}" data-id="${s.id}">${esc(s.name)}${on ? `<small>在${esc(par.name.replace(/（.*?）/g, ''))}內</small>` : ''}</button>`; }).join('') : '<span class="tip">都排進去了</span>';
  $('#pool').querySelectorAll('.chip').forEach(b => b.onclick = () => selectSpot(b.dataset.id, true));
}
function refresh() { save(); renderPanel(); rebuildMarkers(); rebuildRoute(); }
function moveStop(from, to) { const a = day().stops; if (to < 0 || to >= a.length) return; const [it] = a.splice(from, 1); a.splice(to, 0, it); state.cursor = to; refresh(); }
function setDay(i) { state.gems = false; document.body.classList.remove('gems'); state.active = i; state.cursor = 0; sunFollow(i < 0 ? null : state.days[i].stops[0], i); document.body.classList.toggle('ov', i < 0); renderRail(); refresh(); flyToDay(i < 0 ? { theta: -.5, phi: .9 } : {}); closeModal(); }
function setNext(id) {
  if (isOverview()) { toast('先從左側選一天，再把景點加進那一天'); return; }
  const a = day().stops, c = clamp(state.cursor, 0, a.length - 1); let j = a.findIndex((st, k) => st.s === id && k > c); if (j < 0) j = a.findIndex(st => st.s === id);
  if (j >= 0 && j !== c) { const [it] = a.splice(j, 1); const at = j < c ? c : c + 1; a.splice(at, 0, it); state.cursor = at; }
  else if (j < 0) { a.splice(c + 1, 0, { s: id, t: '（自訂時間）', n: '新加入的景點' }); state.cursor = Math.min(c + 1, a.length - 1); }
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
function photoList(s) { const own = (album.bySpot.get(s.id) || []).map(p => ({ src: p.src, remote: p.remote, caption: p.cap || (p.demo ? '' : '我們拍的'), credit: p.demo ? `示範照片・${p.credit || ''}` : `我們拍的・${fmtT(p.t)}`, page: p.page || '', own: true, mem: p }));   // 自己拍的排最前面
  const list = [...own, ...(PHOTOS[s.id] || []).map(p => ({ ...p, credit: [p.author, p.license].filter(Boolean).join('・') }))].map((p, i) => ({ ...p, i }));
  if (!list.length) list.push({ src: placeholder(s, 0), caption: '還沒有授權照片', credit: '', page: '', i: 0 }); return list; }
function wireImg(img, s, p) { let tried = false; img.onerror = () => { if (!tried && p.remote) { tried = true; img.src = p.remote; } else { img.onerror = null; img.src = placeholder(s, p.i, '照片載入失敗'); } }; }
function selectSpot(id, open) { const s = spotById[id]; if (!isOverview()) { const k = day().stops.findIndex(st => st.s === id); if (k >= 0) { state.cursor = k; renderPanel(); sunFollow(day().stops[k], state.active, true); } }
  setHover(id); flyTo(s.pos, s.mainland ? 110 : 95, { phi: clamp(cam.phi, .75, 1.05) }); if (open) openModal(id); }
function openModal(id) { $('#card').className = 'card'; delete $('#card').dataset.sheet; modalSpot = id;
  const s = spotById[id], ph = photoList(s), inDay = !isOverview() && day().stops.some(st => st.s === id), days = state.days.map((d, i) => d.stops.some(st => st.s === id) ? i : -1).filter(i => i >= 0);
  const gq = encodeURIComponent((s.mainland ? '東港 ' : '小琉球 ') + s.name.replace(/（.*?）/g, ''));
  // 別名／包含的小景點／所屬景點：免得在別處看到另一個名字，以為是還沒去的點
  const shortName = sp => sp.name.replace(/（.*?）/g, ''), parent = s.partOf ? SPOTS.find(q => q.id === s.partOf) : null, parentDays = parent ? state.days.map((d, i) => d.stops.some(st => st.s === parent.id) ? i : -1).filter(i => i >= 0) : [];
  const kids = SPOTS.filter(q => q.partOf === s.id), inclAll = [...(s.incl || []), ...kids.map(shortName).flatMap(n => n.split('・'))].filter((v, i, a) => a.indexOf(v) === i);
  const aka = (s.alias || inclAll.length || parent) ? `<dl class="aka">${s.alias ? `<div><dt>又稱</dt><dd>${s.alias.map(esc).join('、')}</dd></div>` : ''}${inclAll.length ? `<div><dt>範圍內還有</dt><dd>${inclAll.map(esc).join('、')}<small>（來這裡就一起看到了）</small></dd></div>` : ''}${parent ? `<div><dt>位置</dt><dd>在「${esc(shortName(parent))}」的範圍內，是同一段海岸</dd></div>` : ''}</dl>` : '';
  const tsp = TURTLE_SPOTS.find(t => t.spot === id);
  $('#card').innerHTML = `<div class="car"><button class="close" id="mClose" aria-label="關閉">×</button>
    <div class="slides" id="slides">${ph.map(p => `<div class="slide${p.own ? ' own' : ''}">${p.own ? `<span class="mine">${p.mem.demo ? '示範照片' : '我們拍的'}</span>` : ''}<img ${p.i ? 'loading="lazy"' : ''} alt="${esc(p.caption)}" src="${esc(p.src)}" data-i="${p.i}"><div class="cap">${esc(p.caption)}${p.credit ? `<small>${esc(p.credit)}</small>` : ''}</div></div>`).join('')}</div>
    ${ph.length > 1 ? `<button class="navb p" id="pv" aria-label="上一張">‹</button><button class="navb nx" id="nx" aria-label="下一張">›</button><div class="count" id="count">1 / ${ph.length}</div>` : ''}</div>
    ${ph.length > 1 ? `<div class="thumbs" id="thumbs">${ph.map(p => `<button class="${p.i ? '' : 'on'}${p.own ? ' own' : ''}" data-i="${p.i}" aria-label="第 ${p.i + 1} 張"><img loading="lazy" alt="" src="${esc(p.src)}"></button>`).join('')}</div>` : ''}
    <div class="cb"><h2>${esc(s.name)}</h2>${aka}
    <div class="tags">${days.map(i => `<span style="background:${dayColor(i)};color:#fff">${esc(state.days[i].md)}</span>`).join('')}${isVisited(id) ? '<span class="v">✓ 去過了</span>' : ''}${s.gem ? '<span class="g">★ 私房</span>' : ''}${s.mainland ? '<span class="c">東港・本島</span>' : ''}${!days.length ? (parentDays.length ? `<span class="c">在「${esc(shortName(parent))}」範圍內，${parentDays.map(i => esc(state.days[i].md)).join('、')} 會到</span>` : '<span class="c">還沒排進行程</span>') : ''}${(s.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</div>
    <p class="intro">${esc(s.intro)}</p>${s.gem && nearText(s) ? `<p class="gnear">${esc(nearText(s))}</p>` : ''}
    <div class="grid"><div><b>建議停留</b>${esc(s.stay)}</div><div><b>最佳時段</b>${esc(s.best)}</div><div class="w"><b>${s.gem ? '注意事項' : '潮汐／注意事項'}</b>${esc(s.tide)}</div><div class="w"><b>${s.gem ? '位置' : '交通貼士'}</b>${esc(s.transport)}</div>${s.gem ? `<div class="w"><b>可信度（${esc(GEMS_INFO.checked)} 查證）</b>${esc(s.conf)}</div>` : ''}</div>
    ${s.refs ? `<div class="grefs"><b>來源</b>${s.refs.map(r => `<a href="${esc(r.u)}" target="_blank" rel="noopener">${esc(r.t)} ↗</a>`).join('')}</div>` : ''}
    ${isOverview() ? `<div class="addto"><b>加進哪一天</b>${state.days.map((d, i) => `<button data-d="${i}" class="${days.includes(i) ? 'on' : ''}" style="--c:${dayColor(i)}">${esc(d.md)}${days.includes(i) ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
    ${tsp ? `<div class="tsp"><span class="lvc lv${TLV[tsp.level] || 0}">${TURTLE_SVG}海龜遇見機率：${esc(tsp.level || '資料不足')}</span><span>${esc(tsp.how || '')}</span></div>` : ''}
    <div class="acts mine"><button id="mAdd">＋ 加入我們的照片</button><button id="mVisit">${album.visited[id] ? '✓ 已打卡（點一下取消）' : '我到了，打卡'}</button>${album.bySpot.has(id) ? '<button id="mPlay">▶ 在 3D 裡看回憶</button>' : ''}</div>
    <div class="acts">${tsp || ['snorkel', 'subboat'].includes(id) ? '<button id="mTurtle">海龜與浮潛指南</button>' : ''}${isOverview() ? '' : `<button class="pri" id="mNext">${inDay ? '設為下一站' : '加入今天（下一站）'}</button>`}<button id="mFocus">在 3D 地圖上聚焦</button>
      <a href="https://www.google.com/maps/search/?api=1&query=${gq}" target="_blank" rel="noopener">Google 地圖</a><a href="https://www.google.com/search?tbm=isch&q=${gq}" target="_blank" rel="noopener">更多照片</a></div>
    <div class="coord">座標（${s.approx ? '估計' : esc(SRC_NAME[s.src] || '')}）${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}${ph.some(p => p.page) ? '・照片來自 Wikimedia Commons，點開大圖可看作者與授權' : ''}</div></div>`;
  $('#modal').classList.add('open'); $('#mClose').onclick = closeModal; $('#mAdd').onclick = () => pickFiles(id); $('#mVisit').onclick = () => toggleVisit(id); if ($('#mPlay')) $('#mPlay').onclick = () => startMemories(id);
  if ($('#mNext')) $('#mNext').onclick = () => { setNext(id); closeModal(); };
  $('#card').querySelectorAll('.addto button').forEach(b => b.onclick = () => addToDay(id, +b.dataset.d));
  $('#mFocus').onclick = () => { closeModal(); flyTo(s.pos, 42, { phi: 1.08 }); }; if ($('#mTurtle')) $('#mTurtle').onclick = () => openTurtleGuide(tsp?.id);
  const sl = $('#slides'); sl.scrollLeft = 0;
  sl.querySelectorAll('img').forEach(img => { wireImg(img, s, ph[+img.dataset.i]); img.onclick = () => openLightbox(s, ph, +img.dataset.i); });
  if (ph.length > 1) { const go = i => sl.scrollTo({ left: clamp(i, 0, ph.length - 1) * sl.clientWidth, behavior: 'smooth' }), cur = () => Math.round(sl.scrollLeft / sl.clientWidth);
    $('#pv').onclick = () => go(cur() - 1); $('#nx').onclick = () => go(cur() + 1); const th = $('#thumbs'); th.querySelectorAll('button').forEach(b => { b.onclick = () => go(+b.dataset.i); wireImg(b.firstChild, s, ph[+b.dataset.i]); });
    sl.onscroll = () => { const i = cur(); $('#count').textContent = `${i + 1} / ${ph.length}`; th.querySelectorAll('button').forEach((b, k) => { b.classList.toggle('on', k === i); if (k === i) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }); }; }
}
function closeModal() { $('#modal').classList.remove('open'); modalSpot = null; }
/* 海龜與浮潛指南：出沒點＋遇見機率、評價好的浮潛業者、報名時間、規定、資料來源（內容都在 data.js，附來源與查詢日期） */
function openTurtleGuide(focus) { const card = $('#card'), lvc = l => `<span class="lvc lv${TLV[l] || 0}">${esc(l || '資料不足')}</span>`, link = u => `<a href="${esc(u)}" target="_blank" rel="noopener">`;
  const srcRef = (arr, list) => (arr || []).map(i => list[i] ? `${link(list[i].u)}[${i + 1}]</a>` : '').join('');
  const pts = arr => `<ul class="pts">${arr.map(x => `<li>${esc(x.t ?? x)} ${srcRef(x.src, TURTLE_INFO.sources)}</li>`).join('')}</ul>`;
  if (state.cine) stopCine(); closeGoogleStreet(); card.className = 'card guide'; card.dataset.sheet = 'turtle'; modalSpot = null;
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
  $('#lbPrev').style.display = $('#lbNext').style.display = lb.list.length > 1 ? '' : 'none';
  if (p.own && p.mem && !p.mem.demo && !p.mem.baked) { const box = document.createElement('div'); box.className = 'lba'; box.innerHTML = '<button data-a="cap">改說明</button><button data-a="time">改日期</button><button data-a="del">刪除</button>'; $('#lbTxt').appendChild(box); box.onclick = e => { e.stopPropagation(); editPhoto(p.mem, e.target.dataset.a); }; } }
const lbStep = d => { if (lb.list.length > 1) { lb.i = (lb.i + d + lb.list.length) % lb.list.length; showLightbox(); } };
$('#lbPrev').onclick = e => { e.stopPropagation(); lbStep(-1); }; $('#lbNext').onclick = e => { e.stopPropagation(); lbStep(1); };
{ let sx = null; const el = $('#lb'); el.addEventListener('pointerdown', e => { sx = e.clientX; }); el.addEventListener('pointerup', e => { if (sx != null && Math.abs(e.clientX - sx) > 45) lbStep(e.clientX < sx ? 1 : -1); sx = null; }); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
$('#lbClose').onclick = () => $('#lb').classList.remove('open'); $('#lb').addEventListener('click', e => { if (e.target.id === 'lb') $('#lb').classList.remove('open'); });
addEventListener('keydown', e => { const lbOpen = $('#lb').classList.contains('open');
  if (e.key === 'Escape') { if (placing) setPlacing(false); if (gsv.on) return closeGoogleStreet(); if (state.cine) stopCine(); else if (street.on && !lbOpen && !$('#modal').classList.contains('open')) exitStreet(); else if (lbOpen) $('#lb').classList.remove('open'); else closeModal(); }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const d = e.key === 'ArrowLeft' ? -1 : 1; if (lbOpen) lbStep(d); else if ($('#modal').classList.contains('open')) { const sl = $('#slides'); sl && sl.scrollBy({ left: d * sl.clientWidth, behavior: 'smooth' }); } } });

/* ---------- 11c 拍照指南：這趟每天的光線時間（依真實太陽位置算）、D5600 設定、底片相機、各景點怎麼拍 ----------
   內容在 data.js 的 PHOTO_GUIDE（相機規格有來源；拍法是一般攝影建議，畫面上有註明）。「在 3D 裡看」＝飛到那個景點並把時間調到建議的時刻。 */
const COMPASS16 = ['北', '北北東', '東北', '東北東', '東', '東南東', '東南', '南南東', '南', '南南西', '西南', '西南西', '西', '西北西', '西北', '北北西'], compassName = az => COMPASS16[Math.round(az / 22.5) % 16];
function sunTimes(date) {                     // 黃金時段＝太陽高度 6° 以下；藍調＝日落後到太陽在地平線下 6°
  const s0 = solar(date, 12), cross = (from, to, el) => { const st = (to - from) / 240; for (let h = from, k = 0; k < 240; k++, h += st) { const a = solar(date, h).el, b = solar(date, h + st).el; if ((a - el) * (b - el) <= 0) return h + st * (el - a) / ((b - a) || 1); } return to; };
  return { rise: s0.rise, set: s0.set, gAm: cross(s0.rise, s0.rise + 2, 6), gPm: cross(s0.set - 2, s0.set, 6), blue: cross(s0.set, s0.set + 1.2, -6), dawn: cross(s0.rise - 1.2, s0.rise, -6), azRise: solar(date, s0.rise).az, azSet: solar(date, s0.set).az };
}
const tripDate = i => { const d0 = parseDate(trip.start); return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i); };
function photoHour(tok, st) { if (typeof tok === 'number') return tok; const m = /^([a-zA-Z]+)([+-][\d.]+)?$/.exec(tok); return m && st[m[1]] != null ? st[m[1]] + (+m[2] || 0) : 12; }
function previewLight(di, h, spotId) { closeModal(); if (compact() || shortScreen()) togglePanel(true); tod.play = false; tod.date = tripDate(Math.max(di, 0)); setTime(h, 1.4); const s = spotId && spotById[spotId];
  if (s) { const az = solar(tod.date, h).az * D2R, low = solar(tod.date, h).el < 12; setHover(s.hid ? null : s.id); flyTo(s.pos, s.mainland ? 90 : 70, { phi: low ? 1.3 : 1.12, theta: low ? -az : cam.theta }); }      // 太陽低的時候鏡頭朝向太陽，直接看到逆光的樣子
  toast(`${state.days[Math.max(di, 0)]?.md || ''} ${hhmm(h)} 的光線${s ? `・${s.name.replace(/（.*?）/g, '')}` : ''}（右下角的時間鈕可以再調）`); }
function openPhotoGuide() { const G = PHOTO_GUIDE, link = u => `<a href="${esc(u)}" target="_blank" rel="noopener">`, ref = arr => (arr || []).map(i => G.refs[i] ? `${link(G.refs[i].u)}[${i + 1}]</a>` : '').join('');
  const pts = arr => `<ul class="pts">${arr.map(x => `<li>${x.b ? `<b>${esc(x.b)}</b>：` : ''}${esc(x.t ?? x)} ${ref(x.src)}</li>`).join('')}</ul>`;
  const days = state.days.map((d, i) => ({ d, i, st: sunTimes(tripDate(i)) })), dayOf = id => state.days.map((d, i) => d.stops.some(st => st.s === id) ? i : -1).filter(i => i >= 0);
  const light = `<div class="tw"><table class="lt"><tr><th>日期</th><th>日出</th><th>早上黃金時段</th><th>傍晚黃金時段</th><th>日落（方位）</th><th>藍調到</th><th></th></tr>${days.map(({ d, i, st }) => `<tr><td>${esc(d.md)} ${esc(d.wd)}</td><td>${hhmm(st.rise)}</td><td>${hhmm(st.rise)}–${hhmm(st.gAm)}</td><td>${hhmm(st.gPm)}–${hhmm(st.set)}</td><td>${hhmm(st.set)}（${compassName(st.azSet)} ${Math.round(st.azSet)}°）</td><td>${hhmm(st.blue)}</td><td><button data-pl="${i}|${st.gPm.toFixed(3)}|">看傍晚的光</button></td></tr>`).join('')}</table></div>`;
  const recipes = G.d5600.recipes.map(r => { const sp = r.spot && spotById[r.spot], ds = sp ? dayOf(sp.id) : [], di = ds[0] ?? 0, h = r.at != null ? photoHour(r.at, days[di]?.st || days[0].st) : null;
    return `<div class="rc"><b>${esc(r.name)}</b><span class="set">${esc(r.set)}</span><p>${esc(r.why)}</p>${sp && h != null ? `<button data-pl="${di}|${h.toFixed(3)}|${sp.id}">在 3D 裡看 ${hhmm(h)} 的${esc(sp.name.replace(/（.*?）/g, ''))}</button>` : ''}</div>`; }).join('');
  const spots = G.spots.filter(x => spotById[x.spot]).map(x => { const sp = spotById[x.spot], ds = dayOf(sp.id), di = ds[0] ?? 0, st = days[di]?.st || days[0].st, h = photoHour(x.at, st), so = solar(tripDate(di), h);
    return `<tr><td><b>${esc(sp.name.replace(/（.*?）/g, ''))}</b><br><span class="nt">${ds.length ? ds.map(k => esc(state.days[k].md)).join('、') + ' 會到' : '還沒排進行程'}</span></td><td>${hhmm(h)}<br><span class="nt">${so.el > 0 ? `太陽在${compassName(so.az)}、高度 ${Math.round(so.el)}°` : (h < 12 ? '太陽還沒出來，天空先亮' : '太陽已下山，天空還亮')}</span></td><td>${esc(x.tip)}</td><td><button data-pl="${di}|${h.toFixed(3)}|${sp.id}">在 3D 裡看</button></td></tr>`; }).join('');
  const card = sheet('photo', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" style="vertical-align:-4px;margin-right:6px"><path d="M4 8h3.2l1.5-2.2h6.6L16.8 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.2" r="3.4"/></svg>拍照指南：D5600 與底片', `<div class="pg">
    <p class="intro">${esc(G.intro)}</p><nav><a href="#pgLight">光線時間</a><a href="#pgSpots">各景點怎麼拍</a><a href="#pgD">Nikon D5600</a><a href="#pgFilm">底片相機</a><a href="#pgSea">海邊保養</a></nav>
    <h3 id="pgLight">這趟每天的光線時間</h3><p class="tip">依小琉球的經緯度與日期算出來的太陽位置（和年曆大約差 1–3 分鐘；山或雲擋住會更早暗）。黃金時段＝太陽高度 6° 以下，光線又斜又暖；藍調＝日落後天空變深藍的那 20 分鐘左右。</p>${light}
    ${G.moon ? `<p class="tip">${esc(G.moon.t)} ${ref(G.moon.src)}</p>` : ''}
    <h3 id="pgSpots">這趟各景點怎麼拍</h3><p class="tip">${esc(G.spotsNote)}</p><div class="tw"><table><tr><th>景點</th><th>建議時刻</th><th>拍法</th><th></th></tr>${spots}</table></div>
    <h3 id="pgD">Nikon D5600：先設定好這幾樣</h3><p class="tip">${esc(G.d5600.note)}</p>${pts(G.d5600.setup)}
    <h3>D5600：照著設就能拍的六種情境</h3>${recipes}
    <h3>D5600：拍得更好看的五個習慣</h3>${pts(G.d5600.habits)}
    <h3 id="pgFilm">底片相機：怎麼選</h3><p class="tip">${esc(G.film.note)}</p>
    ${G.film.cams.map(c => `<div class="rc"><b>${esc(c.name)}</b><span class="set">${esc(c.kind)}</span><p>${esc(c.why)} ${ref(c.src)}</p><p class="nt">${esc(c.watch)}</p></div>`).join('')}
    <h3>底片：這趟帶什麼</h3>${pts(G.film.stocks)}<h3>底片：拍的時候</h3>${pts(G.film.tips)}
    <h3 id="pgSea">海邊與浮潛：器材保養</h3>${pts(G.sea)}
    <h3>資料來源（${esc(G.checked)} 查證）</h3><ol class="srcs">${G.refs.map(r => `<li>${link(r.u)}${esc(r.t)}</a></li>`).join('')}</ol>
    <p class="tip">${esc(G.disclaimer)}</p></div>`);
  card.querySelectorAll('[data-pl]').forEach(b => b.onclick = () => { const [di, h, id] = b.dataset.pl.split('|'); previewLight(+di, +h, id || null); });
  card.querySelectorAll('nav a').forEach(a => a.onclick = e => { e.preventDefault(); card.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}
/* =====================================================================
 * 12. 點擊與懸停（用螢幕距離挑最近的景點，手指粗也點得到）
 * ===================================================================== */
function pick(e, r = TOUCH ? 34 : 22) { let best = null, bd = r * r; for (const s of SPOTS) if (!s.hid) for (const y of [0, s.h0 * (s.modelObj ? s.modelObj.scale.x : 1) * .5]) { _v.set(s.pos.x, s.pos.y + y, s.pos.z).project(camera); if (_v.z > 1) continue;
  const d = ((_v.x * .5 + .5) * innerWidth - e.clientX) ** 2 + ((-_v.y * .5 + .5) * innerHeight - e.clientY) ** 2; if (d < bd) { bd = d; best = s.id; } } return best; }
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => { if (!down) return; const mv = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null; if (mv < 6 && dt < 500 && !state.cine) { const id = placing ? null : (pickMem(e) || pick(e)); if (id) selectSpot(id, true); else if (placing) dropPeg(e.clientX, e.clientY); else if (street.on) streetClick(e.clientX, e.clientY); } });
canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !cam.busy && !sdrag) setHover(pickMem(e) || pick(e)); });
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
  if (state.cine) return stopCine(); const run = ++cineRun; state.cine = true; tod.saved = { h: tod.h, date: tod.date }; document.body.classList.add('cine'); closeModal(); $('#settings').classList.remove('open'); declutter.dirty = true;
  const orbit = async (t, dist, phi, sweep, ms) => { const th = cam.theta; flyTween = gsap.to({}, { duration: .01 }); await flyTo(t, dist, { phi, theta: th + sweep * .25, dur: 2.6, ease: 'power2.inOut' }); if (run !== cineRun) return;
    await new Promise(res => { flyTween = flyTo(t, dist * .9, { phi: phi + .04, theta: cam.theta + sweep, dur: ms / 1000, ease: 'none' }); flyTween.eventCallback('onComplete', () => { flyTween = null; res(); }); const chk = () => { if (run !== cineRun) res(); else if (flyTween) requestAnimationFrame(chk); }; chk(); }); };
  subtitle(trip.builtin ? '小琉球' : trip.title, isOverview() ? `${tripDates(trip, state.days).long}・${state.days.length} 天行程` : `${day().md}（${day().wd}）${day().title}`);
  await orbit({ x: 0, z: 0 }, 760, 1.16, .9, 9000);
  const stops = isOverview() ? [...new Set(state.days.flatMap(d => d.stops.map(st => st.s)))].map(s => ({ s })) : day().stops;
  for (let i = 0; i < stops.length && run === cineRun; i++) { const st = stops[i], s = spotById[st.s]; if (i && stops[i - 1].s === st.s) continue;
    subtitle(`${isOverview() ? '' : i + 1 + '．'}${s.name.replace(/（.*?）/g, '')}`, [st.t, st.n].filter(Boolean).join('　') || s.intro.slice(0, 38) + '…'); setHover(s.id); if (!isOverview()) sunFollow(st, state.active);
    await orbit(s.pos, s.mainland ? 120 : 88, 1.2, .7, 5200); }
  if (run === cineRun) stopCine(true);
}
function stopCine(done) { if (!state.cine) return; cineRun++; state.cine = false; document.body.classList.remove('cine'); memCleanup(); if (tod.saved) { tod.date = tod.saved.date; setTime(tod.saved.h); tod.saved = null; } subtitle(''); setHover(null); if (flyTween) { flyTween.kill(); flyTween = null; } declutter.dirty = true; if (done) flyToDay(); }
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
 * 17. 旅程與回憶：多趟旅程、自己拍的照片（立在 3D 地圖上）、打卡、回憶放映
 *     資料與儲存在 trips.js／store.js／album.js，這裡只管畫面。
 *     照片預設只存在這台裝置（IndexedDB）；要放上網站要先「匯出備份」再跑 tools/add_memories.py。
 * ===================================================================== */
const album = { list: [], bySpot: new Map(), visited: {}, demo: false, urls: [] };      // 目前這趟旅程的照片與打卡
const stands = [], memGroup = new THREE.Group(); scene.add(memGroup);                   // 景點上方的拍立得（最多疊 3 張）
const mem = { on: false, ring: null, skip: null };                                      // 回憶放映的狀態
let modalSpot = null;
const pad2 = n => String(n).padStart(2, '0'), shortNm = s => s.name.replace(/（.*?）/g, ''), uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtT = t => { if (!t) return '時間不明'; const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
function isVisited(id) { return !!album.visited[id] || album.bySpot.has(id); }
/** 示範照片：拿這趟行程各站的 Commons 授權照片假裝是回憶（只在記憶體，不會存） */
function demoPhotos() { const out = [], d0 = parseDate(trip.start);
  state.days.forEach((d, di) => d.stops.forEach((st, k) => { const m = /(\d{1,2})[:：](\d{2})/.exec(st.t || ''), base = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + di, m ? +m[1] : 9 + k, m ? +m[2] : 0).getTime();
    (PHOTOS[st.s] || []).slice(0, 3).forEach((p, j) => { if (!out.some(o => o.src === p.src)) out.push({ id: `demo-${st.s}-${di}-${j}`, spot: st.s, t: base + j * 6 * 60000, cap: p.caption, credit: [p.author, p.license].filter(Boolean).join('・'), page: p.page, remote: p.remote, w: p.w, h: p.h, src: p.src, th: p.src, own: true, demo: true }); }); }));
  return out; }
async function loadAlbum() { const tid = trip.id, my = ++loadAlbum.n; let list = [];
  if (album.demo) list = demoPhotos();
  else { list = Object.entries((ALBUM.photos || {})[tid] || {}).flatMap(([spot, a]) => a.map(p => ({ ...p, spot, th: p.th || p.src, own: true, baked: true })));
    let rows = []; try { rows = await dbAll(tid); } catch (e) {} if (my !== loadAlbum.n) return; const seen = new Set(list.map(p => p.id)), urls = [];
    for (const r of rows) { if (seen.has(r.id) || !r.blob) continue; const src = URL.createObjectURL(r.blob), th = r.thumb ? URL.createObjectURL(r.thumb) : src; urls.push(src, th); list.push({ id: r.id, spot: r.spot || '', t: r.t, cap: r.cap || '', w: r.w, h: r.h, src, th, own: true }); }
    const old = album.urls; album.urls = urls; setTimeout(() => old.forEach(u => URL.revokeObjectURL(u)), 4000); }
  list.sort((a, b) => (a.t || 0) - (b.t || 0)); album.list = list; album.bySpot = new Map();
  for (const p of list) { if (!spotById[p.spot]) continue; if (!album.bySpot.has(p.spot)) album.bySpot.set(p.spot, []); album.bySpot.get(p.spot).push(p); }
  album.visited = visitedOf(tid); rebuildStands(); rebuildMarkers(); renderPanel(); renderStats(); renderTrip(); }
loadAlbum.n = 0;
/** 沒有拍攝時間的照片（底片掃描檔）：用行程表上這一站的日期時間 */
function guessTime(spot) { const d0 = parseDate(trip.start);
  for (let di = 0; di < state.days.length; di++) { const st = state.days[di].stops.find(x => x.s === spot); if (st) { const m = /(\d{1,2})[:：](\d{2})/.exec(st.t || ''); return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + di, m ? +m[1] : 12, m ? +m[2] : 0).getTime(); } } return 0; }
const inTrip = t => { const d0 = parseDate(trip.start).getTime(); return t >= d0 && t < d0 + state.days.length * 864e5; };
/** 加照片。spot = 景點 id；沒給就用照片裡的 GPS 找最近的景點（300 m 內），找不到先放「還沒放到景點」 */
async function addPhotos(spot, files) { if (!files.length) return 0; if (album.demo) album.demo = false; let ok = 0, bad = 0, auto = 0, loose = 0, kept = true; toast(`處理 ${files.length} 張照片中…`);
  for (const f of files) { try { const r = await prepPhoto(f); let sp = spot || '';
      if (!sp && r.lat != null) { const q = toLocal(r.lat, r.lon); let bd = 30 * 30; for (const s of SPOTS) { const o = s.raw || s.pos, d = (o.x - q.x) ** 2 + (o.z - q.z) ** 2; if (d < bd) { bd = d; sp = s.id; } } if (sp) auto++; }
      if (!sp) loose++; const t = r.timed || inTrip(r.t) ? r.t : (sp && guessTime(sp)) || r.t;
      if (!await dbPut({ id: uid(), trip: trip.id, spot: sp, t, cap: '', w: r.w, h: r.h, blob: r.blob, thumb: r.thumb })) kept = false; ok++; } catch (e) { bad++; } }
  if (ok && kept) askPersist(); await loadAlbum(); reopen();
  toast(ok ? `已加入 ${ok} 張照片${auto ? `，${auto} 張依照片的定位放到景點` : ''}${loose ? `，${loose} 張還沒放到景點（到「回憶」裡指定）` : ''}${bad ? `；${bad} 個檔案讀不了` : ''}${kept ? '' : '。⚠ 這個瀏覽器不能保存照片，重新整理就會不見'}` : '這些檔案讀不了（請選照片檔）'); return ok; }
const fileIn = $('#fileIn'), zipIn = $('#zipIn'); let fileSpot = null;
function pickFiles(spot) { fileSpot = spot || null; fileIn.value = ''; fileIn.click(); }
fileIn.onchange = () => { const files = [...fileIn.files]; if (files.length) addPhotos(fileSpot, files); };
zipIn.onchange = () => { const f = zipIn.files[0]; if (f) importAlbum(f).catch(e => toast('匯入失敗：' + e.message)); };
function reopen() { if (!$('#modal').classList.contains('open')) return; if (modalSpot) openModal(modalSpot); else if ($('#card').dataset.sheet === 'album') openAlbum(); else if ($('#card').dataset.sheet === 'trips') openTrips(); }
function toggleVisit(id) { const on = !album.visited[id]; setVisited(trip.id, id, on ? Date.now() : 0); album.visited = visitedOf(trip.id); rebuildMarkers(); renderPanel(); renderStats(); reopen(); toast(on ? `已在「${shortNm(spotById[id])}」打卡` : '已取消打卡'); }
async function editPhoto(m, a) {
  if (a === 'cap') { const v = prompt('這張照片的說明', m.cap || ''); if (v == null) return; await dbUpdate(m.id, { cap: v.trim() }); }
  else if (a === 'time') { const d = new Date(m.t || Date.now()), v = prompt('拍攝時間（照這個格式寫：2027-01-30 15:40）', `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`); if (v == null) return;
    const mm = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(v.trim()); if (!mm) { toast('看不懂這個時間，請照 2027-01-30 15:40 這樣寫'); return; } await dbUpdate(m.id, { t: new Date(+mm[1], mm[2] - 1, +mm[3], +(mm[4] || 12), +(mm[5] || 0)).getTime() }); }
  else if (a === 'del') { if (!confirm('刪除這張照片？（只會從這台裝置刪掉，刪了就拿不回來）')) return; await dbDel(m.id); }
  else return;
  $('#lb').classList.remove('open'); await loadAlbum(); reopen(); }

/* ---------- 17-1 拍立得立牌：有照片的景點上方浮著一小疊，永遠面向鏡頭 ---------- */
const polGeo = new THREE.PlaneGeometry(1, 1.2), polMat = (tex, depthTest = false) => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, depthTest, depthWrite: false, transparent: true });
function polaroidTex(p, count) { const c = document.createElement('canvas'); c.width = 256; c.height = 308; const g = c.getContext('2d'), tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const paint = img => { g.fillStyle = '#efe9dc'; g.fillRect(0, 0, 256, 308); g.fillStyle = '#c9c2b2'; g.fillRect(0, 0, 256, 2); g.fillRect(0, 306, 256, 2); g.fillRect(0, 0, 2, 308); g.fillRect(254, 0, 2, 308);
    const gr = g.createLinearGradient(14, 14, 242, 242); gr.addColorStop(0, '#1b4468'); gr.addColorStop(1, '#2e8f96'); g.fillStyle = gr; g.fillRect(14, 14, 228, 228);
    if (img) { const iw = img.naturalWidth, ih = img.naturalHeight, s = Math.min(iw, ih); g.drawImage(img, (iw - s) / 2, (ih - s) / 2, s, s, 14, 14, 228, 228); }
    const d = p.t ? new Date(p.t) : null; g.fillStyle = '#4a4338'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 27px system-ui, "Noto Sans TC", sans-serif'; g.fillText(d ? `${d.getMonth() + 1}/${d.getDate()}` : '', 128, 276);
    if (count > 1) { g.fillStyle = '#ff7a59'; g.beginPath(); g.arc(220, 38, 27, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = '700 30px system-ui, sans-serif'; g.fillText(String(count), 220, 40); }
    tex.needsUpdate = true; };
  paint(null); const im = new Image(); im.crossOrigin = 'anonymous'; let tried = false; im.onload = () => { try { paint(im); } catch (e) {} }; im.onerror = () => { if (!tried && p.remote) { tried = true; im.src = p.remote; } }; im.src = p.th || p.src; return tex; }
const freeMesh = o => { if (o.material) { o.material.map && o.material.map.dispose(); o.material.dispose(); } };
function rebuildStands() { memGroup.traverse(freeMesh); memGroup.clear(); stands.length = 0; let i = 0;
  for (const [id, list] of album.bySpot) { const g = new THREE.Group(), n = Math.min(list.length, 3);
    for (let k = n - 1; k >= 0; k--) { const m = new THREE.Mesh(polGeo, polMat(polaroidTex(list[k], k ? 0 : list.length))); m.position.set([0, -.3, .3][k], [0, .05, .02][k], 0); m.rotation.z = [-.05, .2, -.17][k]; m.renderOrder = 3 - k; g.add(m); }
    g.scale.setScalar(1e-4); memGroup.add(g); stands.push({ id, s: spotById[id], g, list, ph: (i++) * 1.7, k: 0, sx: 0, sy: 0, sp: 0 }); } }
function updateMem(dt, t, pxw) {
  const show = !street.on && !state.g3d && !state.cine; memGroup.visible = stands.length > 0 && (show || stands.some(s => s.k > .02));
  if (memGroup.visible) { const ppx = clamp(78 - cam.dist * .05, 38, 64);                       // 螢幕上的大小（像素）：拉遠時小一點
    for (const st of stands) { const s = st.s, base = s.pos.y + (s.modelObj && !state.g3d ? s.h0 * s.modelObj.scale.x : 0) + cam.dist * .012; _v.set(s.pos.x, base, s.pos.z); const d = camera.position.distanceTo(_v), u = d * pxw;
      st.k += ((show ? (state.hovered === st.id ? 1.2 : 1) : 0) - st.k) * Math.min(1, dt * 7);
      st.g.position.set(s.pos.x, base + u * (42 + ppx * .66) + Math.sin(t * 1.5 + st.ph) * u * 3, s.pos.z); st.g.quaternion.copy(camera.quaternion); st.g.scale.setScalar(Math.max(u * ppx * st.k, 1e-4)); st.g.renderOrder = 10 + 1000 / (1 + d);   // 近的後畫
      _v.copy(st.g.position).project(camera); st.sx = (_v.x * .5 + .5) * innerWidth; st.sy = (-_v.y * .5 + .5) * innerHeight; st.sp = !show || _v.z > 1 || _v.z < -1 ? 0 : ppx * st.k; } }
  if (mem.ring) updateRing(dt, t);
}
function pickMem(e) { let best = null, bd = 1e9; for (const st of stands) { if (!st.sp) continue; const dx = Math.abs(e.clientX - st.sx), dy = Math.abs(e.clientY - st.sy); if (dx < st.sp * .66 && dy < st.sp * .72 && dx + dy < bd) { bd = dx + dy; best = st.id; } } return best; }

/* ---------- 17-2 回憶放映：飛到每個有照片的地方，照片繞著地標轉出來，再一張張放大 ---------- */
function buildRing(id) { clearRing(); const s = spotById[id], list = (album.bySpot.get(id) || []).slice(0, 12), g = new THREE.Group(); g.renderOrder = 5000;
  const cards = list.map((p, i) => { const m = new THREE.Mesh(polGeo, polMat(polaroidTex(p, 0), true)); m.material.opacity = 0; g.add(m); const c = { m, p, a: i / list.length * Math.PI * 2, k: 0 };
    gsap.to(c, { k: 1, duration: 1, delay: .1 * i, ease: 'back.out(1.5)' }); gsap.to(m.material, { opacity: 1, duration: .35, delay: .1 * i }); return c; });
  scene.add(g); mem.ring = { g, s, cards, rot: 0, front: -1, c: new THREE.Vector3(), size: 1 }; }
function clearRing() { const r = mem.ring; if (!r) return; mem.ring = null; r.cards.forEach(c => { gsap.killTweensOf(c); gsap.killTweensOf(c.m.material); freeMesh(c.m); }); scene.remove(r.g); }
function updateRing(dt, t) { const r = mem.ring, s = r.s, top = s.pos.y + (s.modelObj ? s.h0 * s.modelObj.scale.x : 0); r.c.set(s.pos.x, top, s.pos.z); const D = camera.position.distanceTo(r.c), size = D * .15, R = D * .27; r.c.y = top + size * .8; r.size = size;
  const ac = Math.atan2(camera.position.z - r.c.z, camera.position.x - r.c.x);
  if (r.front >= 0 && r.cards[r.front]) { let da = ac - r.cards[r.front].a - r.rot; da = ((da + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; r.rot += da * Math.min(1, dt * 3.2); } else r.rot += dt * .3;   // 要放大的那張轉到最前面
  for (const c of r.cards) { const a = c.a + r.rot, near = (Math.cos(a - ac) + 1) / 2;
    c.m.position.set(r.c.x + Math.cos(a) * R * c.k, r.c.y + Math.sin(t * 1.2 + c.a * 3) * size * .04 - (1 - c.k) * size * .6, r.c.z + Math.sin(a) * R * c.k); c.m.quaternion.copy(camera.quaternion); c.m.rotateZ(Math.sin(t * .9 + c.a * 5) * .05);
    c.m.scale.setScalar(Math.max(size * (.3 + .7 * c.k) * (.84 + .16 * near), 1e-4)); } }
function cardRect(i) { const r = mem.ring, c = r && r.cards[i]; if (!c) return null; _v.copy(c.m.position).project(camera); return { x: (_v.x * .5 + .5) * innerWidth, y: (-_v.y * .5 + .5) * innerHeight, w: c.m.scale.x / (camera.position.distanceTo(c.m.position) * routeU.uPx.value) }; }
/** 等 ms 毫秒；點一下畫面（mem.skip）或放映被中斷就提早結束 */
function memWait(ms, run) { return new Promise(res => { const t0 = performance.now(); mem.skip = res; (function w() { if (run !== cineRun || performance.now() - t0 >= ms) res(); else requestAnimationFrame(w); })(); }); }
const tweenDone = (tw, run) => new Promise(res => { if (!tw) return res(); tw.eventCallback('onComplete', () => { if (flyTween === tw) flyTween = null; res(); }); (function chk() { if (run !== cineRun || flyTween !== tw) res(); else requestAnimationFrame(chk); })(); });
async function present(c, i, run, s) { const p = c.p, fig = $('#memFig'), img = $('#memImg'), box = $('#memShow'); if (!mem.ring) return; mem.ring.front = i;
  await new Promise(res => { let tried = false, fin = false; const done = () => { if (fin) return; fin = true; img.onload = img.onerror = null; res(); }; img.onload = done;
    img.onerror = () => { if (!tried && p.remote) { tried = true; img.src = p.remote; } else { img.onerror = null; img.src = placeholder(s, i, '照片載入失敗'); } }; img.src = p.src; setTimeout(done, 4000); });
  await memWait(650, run); if (run !== cineRun) return;
  $('#memCap').textContent = shortNm(s); $('#memMeta').textContent = [p.demo ? '示範照片' : fmtT(p.t), p.cap, p.demo ? p.credit : ''].filter(Boolean).join('・');
  gsap.set(fig, { clearProps: 'transform,opacity' }); const fr = fig.getBoundingClientRect(), off = () => { const q = cardRect(i) || { x: innerWidth / 2, y: innerHeight / 2, w: 90 }; return { x: q.x - (fr.left + fr.width / 2), y: q.y - (fr.top + fr.height / 2), scale: q.w / Math.max(fr.width, 1) }; };
  box.classList.add('on'); c.m.visible = false;
  gsap.fromTo(fig, { ...off(), rotation: -9, opacity: 0 }, { x: 0, y: 0, scale: 1, rotation: i % 2 ? 1.4 : -1.4, opacity: 1, duration: .95, ease: 'power3.out' }); gsap.fromTo(img, { scale: 1 }, { scale: 1.08, duration: 6, ease: 'none' });
  await memWait(4200, run); c.m.visible = true; if (run !== cineRun) return;
  gsap.to(fig, { ...off(), rotation: 7, opacity: 0, duration: .5, ease: 'power2.in' }); box.classList.remove('on'); await memWait(540, run); }
async function startMemories(only) {
  const groups = [...album.bySpot.entries()].filter(([id]) => !only || id === only).sort((a, b) => (a[1][0].t || 0) - (b[1][0].t || 0));
  if (!groups.length) { toast('這趟旅程還沒有放到景點上的照片'); if (!only) openAlbum(); return; }
  if (state.cine) stopCine(); if (street.on) exitStreet(true); closeGoogleStreet(); closeModal(); $('#lb').classList.remove('open'); $('#settings').classList.remove('open');
  const run = ++cineRun; state.cine = true; mem.on = true; document.body.classList.add('cine', 'mem'); declutter.dirty = true; tod.saved = { h: tod.h, date: tod.date };
  const nP = groups.reduce((a, g) => a + g[1].length, 0);
  if (!only) { subtitle(trip.title, `${tripDates(trip, state.days).long}・${groups.length} 個地方・${nP} 張照片${album.demo ? '（示範）' : ''}`); await tweenDone(flyToPoints(islandPts(), { phi: 1.05, theta: cam.theta + .5, dur: 4.2, ease: 'power2.inOut' }), run); await memWait(900, run); }
  for (const [id, list] of groups) { if (run !== cineRun) return; const s = spotById[id], d = list[0].t ? new Date(list[0].t) : null, dist = s.mainland ? 118 : 92;
    subtitle(shortNm(s), [d ? `${d.getMonth() + 1}/${d.getDate()}（${'日一二三四五六'[d.getDay()]}）` : '', `${list.length} 張`].filter(Boolean).join('・')); setHover(id); if (d && tod.follow) { tod.date = new Date(d.getFullYear(), d.getMonth(), d.getDate()); setTime(d.getHours() + d.getMinutes() / 60, 2); }     // 光線換成拍照那一刻
    await tweenDone(flyTo(s.pos, dist, { phi: 1.16, theta: cam.theta + .7, dur: only ? 1.8 : 2.8, ease: 'power2.inOut' }), run); if (run !== cineRun) return;
    buildRing(id); flyTo(s.pos, dist * .94, { phi: 1.2, theta: cam.theta + 4.2, dur: 90, ease: 'none' });                     // 放照片時背景慢慢繞著地標轉
    await memWait(1300 + 100 * mem.ring.cards.length, run); if (run !== cineRun) return; subtitle('');
    const cards = mem.ring.cards.slice(0, only ? 12 : 5);
    for (let i = 0; i < cards.length; i++) { await present(cards[i], i, run, s); if (run !== cineRun) return; }
    mem.ring.front = -1; mem.ring.cards.forEach((c, i) => { gsap.to(c, { k: 0, duration: .5, delay: .03 * i, ease: 'power2.in' }); gsap.to(c.m.material, { opacity: 0, duration: .45, delay: .03 * i }); }); await memWait(650, run); if (run !== cineRun) return; clearRing(); }
  if (!only) { const v = new Set([...Object.keys(album.visited), ...album.bySpot.keys()]).size; subtitle(trip.title, `到訪 ${v} 個地方・${nP} 張照片`); await tweenDone(flyToPoints(islandPts(), { phi: .95, theta: cam.theta + .6, dur: 4, ease: 'power2.inOut' }), run); await memWait(1800, run); }
  if (run === cineRun) { stopCine(!only); if (only) flyTo(spotById[only].pos, 95, { phi: 1.0 }); }
}
function memCleanup() { if (!mem.on) return; mem.on = false; const sk = mem.skip; mem.skip = null; sk && sk(); clearRing(); document.body.classList.remove('mem'); gsap.killTweensOf($('#memFig')); gsap.killTweensOf($('#memImg')); $('#memShow').classList.remove('on'); gsap.set($('#memFig'), { opacity: 0 }); }
$('#memShow').addEventListener('click', () => { mem.skip && mem.skip(); });

/* ---------- 17-3 旅程：切換、新增、刪除 ---------- */
function renderTrip() { $('#tripName').textContent = trip.title; $('#tripRange').textContent = tripDates(trip, state.days).long + (trip.who ? '・' + trip.who : ''); document.title = `${trip.title}｜3D 互動旅遊手冊`;
  const n = album.list.length, b = $('#btnMem'); b.classList.toggle('has', n > 0); b.querySelector('i').textContent = n ? (album.demo ? '示範' : n) : ''; }
function sheet(kind, title, html) { if (state.cine) stopCine(); closeGoogleStreet(); modalSpot = null; const card = $('#card'); card.className = 'card guide'; card.dataset.sheet = kind;
  card.innerHTML = `<div class="gh"><h2>${title}</h2><button class="close" id="mClose" aria-label="關閉">×</button></div><div class="cb">${html}</div>`; $('#modal').classList.add('open'); $('#mClose').onclick = closeModal; card.scrollTop = 0; return card; }
function switchTrip(id, quiet) { const t = listTrips().find(x => x.id === id); if (!t) return false; if (state.cine) stopCine(); if (street.on) exitStreet(true);
  trip = t; setCurrentTrip(id); album.demo = false; state.days = loadTripDays(trip, validDays); state.active = -1; state.cursor = 0; document.body.classList.add('ov'); closeModal();
  renderRail(); refresh(); renderTrip(); loadAlbum(); const tw = flyTo(cam.target, Math.min(cam.maxDist, cam.dist * 2.2 + 300), { dur: .8, ease: 'power2.in' }); tw.eventCallback('onComplete', () => { flyTween = null; flyToDay({ theta: -.5, phi: .9, dur: 2.2, ease: 'power2.out' }); });   // 先拉高再降下來，像換了一趟旅程
  if (!quiet) toast(`已切換到「${t.title}」`); return true; }
function newTrip(title, start, n) { if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) { toast('請選出發日'); return null; } const t = createTrip({ title, start, n }); if (!t) { toast('建立失敗：這個瀏覽器不能儲存資料'); return null; } switchTrip(t.id, true); toast(`已建立「${t.title}」。從左側選一天，再把景點加進去`); return t; }
async function removeTrip(id) { const t = listTrips().find(x => x.id === id); if (!t || t.builtin || t.baked) return false; for (const r of await dbAll(id)) await dbDel(r.id); deleteTrip(id); if (trip.id === id) switchTrip(listTrips()[0].id, true); return true; }
function openTrips() { const all = listTrips();
  const card = sheet('trips', '旅程', `<p class="tip">每趟旅程有自己的行程、打卡和照片。目前都用同一張 3D 地圖（小琉球＋東港）。</p>
    <ul class="trips">${all.map(t => { const days = t.id === trip.id ? state.days : loadTripDays(t, validDays), n = days.reduce((a, d) => a + d.stops.length, 0);
      return `<li class="${t.id === trip.id ? 'on' : ''}" data-id="${esc(t.id)}"><div class="ti"><b>${esc(t.title)}</b><small>${esc(tripDates(t, days).long)}・${days.length} 天・${n} 站</small><small class="pc"></small></div>
        <span class="ta">${t.id === trip.id ? '<em>目前</em>' : '<button data-a="go" class="pri">切換</button>'}${!t.builtin && !t.baked ? '<button data-a="ren">改名</button><button data-a="del">刪除</button>' : ''}</span></li>`; }).join('')}</ul>
    <h3>新增一趟旅程</h3>
    <form class="newtrip" id="newTrip"><label>名稱<input name="title" required maxlength="30" placeholder="例如：小琉球 夏天再訪"></label><label>出發日<input name="start" type="date" required></label><label>天數<input name="n" type="number" min="1" max="30" value="3" required></label><button class="pri">建立</button></form>
    <p class="tip">要去別的地方（不是小琉球／東港）：那裡的 3D 地圖要另外製作，做好之後才能在這裡選。</p>`);
  card.querySelectorAll('.trips li').forEach(li => { const id = li.dataset.id, t = all.find(x => x.id === id);
    li.querySelectorAll('button').forEach(b => b.onclick = async () => { const a = b.dataset.a;
      if (a === 'go') switchTrip(id);
      else if (a === 'ren') { const v = prompt('旅程名稱', t.title); if (v && v.trim()) { renameTrip(id, v.trim()); if (trip.id === id) { trip.title = v.trim(); renderTrip(); } openTrips(); } }
      else if (a === 'del') { if (!confirm(`刪除「${t.title}」？這趟的行程、打卡和存在這台裝置的照片都會刪掉，拿不回來。`)) return; await removeTrip(id); if ($('#modal').classList.contains('open')) openTrips(); } });
    (async () => { const ids = new Set(Object.values((ALBUM.photos || {})[id] || {}).flat().map(p => p.id)); try { for (const r of await dbAll(id)) ids.add(r.id); } catch (e) {} const el = li.querySelector('.pc'); if (el) el.textContent = `${ids.size} 張照片・打卡 ${Object.keys(visitedOf(id)).length} 站`; })(); });
  $('#newTrip').onsubmit = e => { e.preventDefault(); const f = new FormData(e.target); newTrip(f.get('title'), f.get('start'), +f.get('n')); }; }
$('#btnTrip').onclick = openTrips;
$('#dayTitle').onclick = () => { if (isOverview() || trip.builtin) return; const v = prompt('這一天的標題', day().title); if (v && v.trim()) { day().title = v.trim(); refresh(); } };

/* ---------- 17-4 回憶相簿：這趟旅程的照片總覽、示範、備份 ---------- */
async function setDemo(on) { album.demo = !!on; await loadAlbum(); reopen(); toast(on ? '示範中：用網路上的授權照片假裝是你的回憶，不會存起來' : '已結束示範'); }
function openAlbum() { const n = album.list.length, used = usedAnywhere(), v = [...used].filter(isVisited).length, un = album.list.filter(p => !spotById[p.spot]), groups = new Map();
  for (const p of album.list) { if (!spotById[p.spot]) continue; const d = p.t ? new Date(p.t) : null, key = d ? `${d.getMonth() + 1}/${d.getDate()}（${'日一二三四五六'[d.getDay()]}）` : '時間不明'; if (!groups.has(key)) groups.set(key, new Map()); const g = groups.get(key); if (!g.has(p.spot)) g.set(p.spot, []); g.get(p.spot).push(p); }
  const thumb = p => `<button class="ath" data-id="${esc(p.id)}" aria-label="看大圖"><img loading="lazy" alt="" src="${esc(p.th || p.src)}"></button>`, noPhoto = Object.keys(album.visited).filter(id => spotById[id] && !album.bySpot.has(id));
  const opts = [...new Set([...state.days.flatMap(d => d.stops.map(st => st.s)), ...SPOTS.map(s => s.id)])].map(id => `<option value="${id}">${esc(shortNm(spotById[id]))}</option>`).join('');
  const card = sheet('album', `回憶｜${esc(trip.title)}`, `<div class="astat"><span><b>${n}</b> 張照片</span><span>已到訪 <b>${v}</b> / ${used.size} 站</span>${album.demo ? '<span class="demo">示範中：這些是網路上的授權照片，不是你的</span>' : ''}</div>
    <div class="acts"><button class="pri" id="aPlay">▶ 回憶放映</button><button id="aAdd">＋ 加入照片</button><button id="aDemo">${album.demo ? '結束示範' : '用示範照片試看'}</button><button id="aExp">匯出備份</button><button id="aImp">匯入備份</button></div>
    <p class="tip">照片只存在<b>這台裝置的瀏覽器</b>裡，不會上傳到網路。換一台裝置、清除瀏覽資料，或太久沒開這個網頁，都可能不見，重要的照片請按「匯出備份」留一份。${dbOk() ? '' : '<br>⚠ 這個瀏覽器目前不能保存照片（可能是無痕模式），重新整理就會不見。'}</p>
    ${un.length ? `<h3>還沒放到景點（${un.length}）</h3><div class="agrid un">${un.map(p => `<div class="aun">${thumb(p)}<select data-id="${esc(p.id)}" aria-label="放到哪個景點"><option value="">放到…</option>${opts}</select></div>`).join('')}</div>` : ''}
    ${[...groups].map(([key, g]) => `<h3>${esc(key)}</h3>${[...g].map(([sid, l]) => `<div class="asp"><button class="go" data-id="${sid}">${esc(shortNm(spotById[sid]))}<small>${l.length} 張</small></button><div class="agrid">${l.map(thumb).join('')}</div></div>`).join('')}`).join('')}
    ${n ? '' : '<div class="aempty">這趟旅程還沒有照片。<br>到了景點之後，打開那個景點的卡片按「＋ 加入我們的照片」；<br>或在這裡按「＋ 加入照片」一次選很多張（手機拍的照片有定位的話，會自動放到最近的景點）。<br>想先看看效果，可以按「用示範照片試看」。</div>'}
    ${noPhoto.length ? `<h3>打卡了但還沒有照片</h3><p class="tip">${noPhoto.map(id => esc(shortNm(spotById[id]))).join('、')}</p>` : ''}`);
  $('#aPlay').onclick = () => startMemories(); $('#aAdd').onclick = () => pickFiles(null); $('#aDemo').onclick = () => setDemo(!album.demo); $('#aExp').onclick = () => exportAlbum().catch(e => toast('匯出失敗：' + e.message)); $('#aImp').onclick = () => { zipIn.value = ''; zipIn.click(); };
  card.querySelectorAll('.ath').forEach(b => b.onclick = () => { const p = album.list.find(q => q.id === b.dataset.id); if (!p) return; const s = spotById[p.spot];
    if (s) { const pl = photoList(s).filter(q => q.own); openLightbox(s, pl, Math.max(0, pl.findIndex(q => q.mem.id === p.id))); }
    else { const pl = un.map((q, i) => ({ src: q.src, caption: q.cap || '還沒放到景點', credit: `我們拍的・${fmtT(q.t)}`, page: '', own: true, mem: q, i })); openLightbox({ id: 'none', name: '還沒放到景點' }, pl, un.indexOf(p)); } });
  card.querySelectorAll('.aun select').forEach(sel => sel.onchange = async () => { if (!sel.value) return; await dbUpdate(sel.dataset.id, { spot: sel.value }); await loadAlbum(); openAlbum(); });
  card.querySelectorAll('.asp .go').forEach(b => b.onclick = () => { closeModal(); selectSpot(b.dataset.id, true); }); }
$('#btnMem').onclick = openAlbum;
/** 備份檔：album.json（旅程、行程、打卡、照片資料）＋ photos/<id>.jpg ＋ thumbs/<id>.jpg */
async function exportAlbum() { const rows = await dbAll(trip.id), files = [], meta = { v: 1, app: 'xlq3d', exported: new Date().toISOString(), trip: { id: trip.id, title: trip.title, start: trip.start, builtin: !!trip.builtin, days: state.days }, visited: album.visited, photos: [] };
  for (const r of rows) { if (!r.blob) continue; meta.photos.push({ id: r.id, spot: r.spot || '', t: r.t, cap: r.cap || '', w: r.w, h: r.h }); files.push({ name: `photos/${r.id}.jpg`, data: new Uint8Array(await r.blob.arrayBuffer()) }); if (r.thumb) files.push({ name: `thumbs/${r.id}.jpg`, data: new Uint8Array(await r.thumb.arrayBuffer()) }); }
  files.unshift({ name: 'album.json', data: new TextEncoder().encode(JSON.stringify(meta, null, 1)) }); const blob = zipStore(files), a = document.createElement('a'), d = new Date();
  a.href = URL.createObjectURL(blob); a.download = `xlq-album-${trip.id}-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}.zip`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  toast(`已匯出備份（${meta.photos.length} 張照片、行程與打卡）`); return blob; }
async function importAlbum(file) { const files = await unzip(await file.arrayBuffer()), mj = files.find(f => f.name === 'album.json'); if (!mj) throw new Error('這不是這個手冊匯出的備份檔');
  const meta = JSON.parse(new TextDecoder().decode(mj.data)); if (meta.app !== 'xlq3d' || !meta.trip || !meta.trip.id) throw new Error('這不是這個手冊匯出的備份檔');
  const tid = meta.trip.id, by = new Map(files.map(f => [f.name, f.data])); let n = 0;
  if (!listTrips().some(t => t.id === tid)) upsertTrip({ id: tid, title: meta.trip.title || '匯入的旅程', start: meta.trip.start, days: (meta.trip.days || []).map(d => ({ md: d.md, wd: d.wd, title: d.title, stops: (d.stops || []).filter(st => st && spotById[st.s]) })) });
  for (const p of meta.photos || []) { const d = by.get(`photos/${p.id}.jpg`); if (!d) continue; const th = by.get(`thumbs/${p.id}.jpg`); await dbPut({ id: p.id, trip: tid, spot: p.spot || '', t: p.t, cap: p.cap || '', w: p.w, h: p.h, blob: new Blob([d], { type: 'image/jpeg' }), thumb: th ? new Blob([th], { type: 'image/jpeg' }) : null }); n++; }
  for (const [k, t] of Object.entries(meta.visited || {})) if (t && spotById[k]) setVisited(tid, k, t);
  if (tid !== trip.id) switchTrip(tid, true); else { album.demo = false; await loadAlbum(); reopen(); } toast(`已匯入「${meta.trip.title || tid}」：${n} 張照片`); return n; }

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
      sun.target.position.copy(cam.target); sun.position.copy(cam.target).addScaledVector(LIGHT_DIR, 900);
      Object.assign(sun.shadow.camera, { left: -sr, right: sr, top: sr, bottom: -sr, near: 100, far: 1900 }); sun.shadow.camera.updateProjectionMatrix(); renderer.shadowMap.needsUpdate = true; } }
  // 模型大小隨距離變化：遠看是醒目的圖示，靠近縮回接近真實比例
  for (const m of scaled) { const k = m.k * clamp(camera.position.distanceTo(m.o.position) / m.far, m.min, 1); m.o.scale.setScalar(m.o.scale.x + (k - m.o.scale.x) * Math.min(1, dt * 8)); }
  updateMem(dt, t, pxw); if (tod.play) { tod.h = (tod.h + dt * 1.2) % 24; applyTime(); updateTimeUI(); }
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
  if (!window.gsap) throw new Error('動畫元件（GSAP）沒有載入成功，請確認網路後重新整理');
  document.body.classList.add('ov');
  await loadRasters();
  waterMat.uniforms.uSdf.value = sdfTex; waterMat.uniforms.uDg.value = dgTex; waterMat.uniforms.uReg.value = regTex;
  const sunk = (x, z) => inRect(IS_RECT, x, z) || inRect(DG_RECT, x, z) ? -3 : regionY(x, z);
  P.region = makePatch('region', RG_RECT, 255, 255, sunk); P.donggang = makePatch('donggang', DG_RECT, MOBILE ? 120 : 220, MOBILE ? 110 : 200, dgY);
  P.island = makePatch('island', IS_RECT, MOBILE ? 260 : 400, MOBILE ? 260 : 400, islandY, true);
  P.region.setCanvas(paintRegion(), 'vector'); P.donggang.setCanvas(paintDonggang(), 'vector'); P.island.setCanvas(paintIsland(), 'vector');
  applyTime(); updateTimeUI(); buildGraph(); placeSpots(); buildBuildings(); buildDetails(); buildTrees(); onIslandTexture(); rebuildModels(); renderRail(); refresh(); updateAttr(); renderTrip(); loadAlbum();
  if (compact() || shortScreen()) togglePanel(true);
  ready = true; loop();
  const l = $('#loading'); l.style.opacity = 0; setTimeout(() => l.remove(), 900);
  flyToDay({ theta: -.5, phi: .92, dur: 3.4, ease: 'power2.inOut' });          // 開場：從高空緩緩降到全島
  initPost();
  loadImagery().then(ok => { if (!ok) toast('連不到衛星圖磚，目前顯示內建的向量地圖（道路與地形仍是真實資料）'); else { let on = false; try { on = !!localStorage.getItem(LS_G3D) && !!getKey(); } catch (e) {} if (on) { $('#chkG3d').checked = true; setG3D(true); } } });
  if (!localStorage.getItem('xlq3d-hint')) { setTimeout(() => toast(TOUCH ? '單指拖曳移動・雙指縮放／旋轉・右下角 ⟲ ⟳ 也能轉' : '左鍵拖曳移動・滾輪縮放・右鍵拖曳或右下角 ⟲ ⟳ 旋轉'), 3800); try { localStorage.setItem('xlq3d-hint', '1'); } catch (e) {} }
}
window.__xlq = { state, SPOTS, segment, cam, P, animated, renderer, scene, water, get treeMesh() { return treeMesh; }, get buildingMesh() { return buildingMesh; }, get post() { return !!composer; }, get perf() { return { fps: Math.round(fpsNow), post: !!composer, treeLod, pixelRatio }; }, set post(v) { if (!v) composer = null; }, toLocal, openModal, setDay, flyTo, startCine, stopCine, TURTLE_SPOTS, openTurtleGuide, street, enterStreet, exitStreet, streetForward, setGems, addToDay, openPhotoGuide, dbDel, gsv, openGoogleStreet, closeGoogleStreet, get rider() { return rider; }, riderObj, tod, setTime, solar, album, stands, mem, get trip() { return trip; }, listTrips, switchTrip, newTrip, removeTrip, addPhotos, loadAlbum, setDemo, openAlbum, openTrips, startMemories, exportAlbum, importAlbum, toggleVisit, get ready() { return ready; }, get g3d() { return g3d; } };
init().catch(err => { console.error(err); const m = $('#loadMsg'); if (m) m.textContent = '載入失敗：' + err.message + '（請用 http:// 開啟，不能直接點兩下開檔案）'; });
