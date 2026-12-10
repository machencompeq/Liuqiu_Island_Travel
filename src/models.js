/**
 * 小琉球 3D 互動旅遊手冊：程序化地標模型
 *
 * 全部用程式「雕」出來（沒有外部模型檔）：BUILD[model]() 回傳一個 THREE.Group，原點在地面、+z 是正面。
 * 尺寸是「遠看用的放大版」；app.js 會依攝影機距離縮小，靠近時接近真實比例。
 * 會動的零件放在 group.userData：beam（燈塔光束）、flare（燈光閃爍）、fl（海龜鰭）、bob（隨浪起伏的船）。
 */
import * as THREE from 'three';

/* ---------- 小工具 ---------- */
const hash = (x, y = 0) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const vn = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
const fbm3 = (x, y, z) => { let s = 0, a = .5, f = 1; for (let i = 0; i < 4; i++) { s += a * (vn(x * f + z * .7 * f, y * f - z * .4 * f)); f *= 2.1; a *= .5; } return s; };
function canvasTex(w, h, draw, rx = 1, ry = 1) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4; return t; }
const speckle = (g, w, h, n, cols, a = .25) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; g.globalAlpha = a * (.4 + hash(i, 7) * .6); const s = 1 + hash(i, 3) * 3; g.fillRect(hash(i, 1) * w, hash(i, 2) * h, s, s); } g.globalAlpha = 1; };

/* ---------- 貼圖（128px 小畫布，程式畫的） ---------- */
const TEX = {
  tile: (base, dark) => canvasTex(128, 128, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { const gr = g.createLinearGradient(x, 0, x + 16, 0); gr.addColorStop(0, 'rgba(0,0,0,.28)'); gr.addColorStop(.35, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(0,0,0,.3)'); g.fillStyle = gr; g.fillRect(x, 0, 16, h); }
    g.fillStyle = dark; g.globalAlpha = .35; for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 2); g.globalAlpha = 1; }, 3, 2),
  rock: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#b9ab92'; g.fillRect(0, 0, w, h); speckle(g, w, h, 900, ['#6d6252', '#d8ccb4', '#8a7d68', '#4f473b'], .5); }, 2, 2),
  plaster: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h); speckle(g, w, h, 300, ['#d9d4c8', '#ffffff', '#c9c4b8'], .3); }),
  wood: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#8a5d38'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 14) { g.fillStyle = 'rgba(40,22,8,.5)'; g.fillRect(0, y, w, 2); }
    speckle(g, w, h, 260, ['#6d4526', '#a9784c'], .35); }, 2, 2),
  stone: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#b4b1a8'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(60,60,55,.45)'; g.lineWidth = 2;
    for (let y = 0; y < h; y += 32) for (let x = (y / 32 % 2) * 32 - 32; x < w; x += 64) g.strokeRect(x, y, 64, 32); speckle(g, w, h, 300, ['#8d8a82', '#d6d3ca'], .3); }, 2, 2),
  stripes: (a, b) => canvasTex(128, 16, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? a : b; g.fillRect(i * 16, 0, 16, h); } }),
  facade: (wall, win, cols, rows) => canvasTex(256, 256, (g, w, h) => { g.fillStyle = wall; g.fillRect(0, 0, w, h); const cw = w / cols, rh = h / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { g.fillStyle = win; g.fillRect(c * cw + cw * .14, r * rh + rh * .2, cw * .72, rh * .52);
      g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(c * cw + cw * .14, r * rh + rh * .2, cw * .72, rh * .1); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(c * cw + cw * .08, r * rh + rh * .76, cw * .84, rh * .07); } }),
  glow: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,250,225,1)'); r.addColorStop(.18, 'rgba(255,236,170,.75)'); r.addColorStop(.5, 'rgba(255,214,120,.16)'); r.addColorStop(1, 'rgba(255,200,90,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); })
};

/* ---------- 材質 ---------- */
const std = (o) => new THREE.MeshStandardMaterial({ roughness: .85, ...o });
export const MAT = {
  rock: std({ map: TEX.rock, vertexColors: true, roughness: 1 }), stone: std({ map: TEX.stone, color: 0xd9d6cc }), white: std({ map: TEX.plaster, color: 0xffffff, roughness: .7 }),
  cream: std({ map: TEX.plaster, color: 0xf3e4c6 }), red: std({ color: 0xa82f25, roughness: .6 }), redDark: std({ color: 0x7c1f1a, roughness: .7 }),
  tile: std({ map: TEX.tile('#d9812b', '#6e3a10'), roughness: .55, side: THREE.DoubleSide }), tileGold: std({ map: TEX.tile('#e9b93f', '#8a6410'), roughness: .35, metalness: .45, side: THREE.DoubleSide }),
  tileBlue: std({ map: TEX.tile('#2f6fb3', '#123a66'), roughness: .5, side: THREE.DoubleSide }), tileGrey: std({ map: TEX.tile('#6f7479', '#2f3336'), roughness: .6, side: THREE.DoubleSide }),
  gold: std({ color: 0xe6b63d, roughness: .3, metalness: .65, emissive: 0x3a2500 }), wood: std({ map: TEX.wood, color: 0xffffff, roughness: .9 }), trunk: std({ color: 0x6b4a30, roughness: 1 }),
  dark: std({ color: 0x20282f, roughness: .55 }), grey: std({ color: 0x9c9c95 }), metal: std({ color: 0xc8ccd0, roughness: .35, metalness: .7 }),
  glass: std({ color: 0x9fd8ee, roughness: .08, metalness: .4, transparent: true, opacity: .55 }), glassWarm: std({ color: 0xfff0b8, emissive: 0xffc94d, emissiveIntensity: .9, roughness: .2, transparent: true, opacity: .75 }),
  leaf: std({ vertexColors: true, roughness: 1 }), frond: std({ color: 0x4f8f3a, roughness: .9, side: THREE.DoubleSide }),
  blue: std({ color: 0x2c64ad, roughness: .5 }), navy: std({ color: 0x1c3f73, roughness: .5 }), yellow: std({ color: 0xf2bf32, roughness: .5 }), coral: std({ color: 0xff7a59, roughness: .55 }), teal: std({ color: 0x2ec4c9, roughness: .5 }),
  hull: std({ color: 0xf5f5f1, roughness: .45 }), pool: std({ color: 0x4fd0ee, roughness: .08, metalness: .2, emissive: 0x0b4f66 }), cave: new THREE.MeshBasicMaterial({ color: 0x07080a }),
  lamp: new THREE.MeshBasicMaterial({ color: 0xfff3b0 }), lantern: std({ color: 0xe03a2a, emissive: 0xb01808, emissiveIntensity: .8, roughness: .5 }),
  shell: std({ vertexColors: true, roughness: .55 }), skin: std({ vertexColors: true, roughness: .8 }), deer: std({ color: 0xb0733f, roughness: .9 }), deerPale: std({ color: 0xead9bd, roughness: .9 }),
  umbA: std({ map: TEX.stripes('#ff7a59', '#fff6e8'), side: THREE.DoubleSide }), umbB: std({ map: TEX.stripes('#2ec4c9', '#fff6e8'), side: THREE.DoubleSide }), umbC: std({ map: TEX.stripes('#f2bf32', '#fff6e8'), side: THREE.DoubleSide }),
  sand: std({ color: 0xeedfb8, roughness: 1 }), skinTone: std({ color: 0xe0ac86, roughness: .8 })
};
const FACADE = { hotel: std({ map: TEX.facade('#f3f0ea', '#33495c', 6, 5), roughness: .6 }), villa: std({ map: TEX.facade('#f6f4ef', '#4a6a80', 4, 2), roughness: .6 }) };

/* ---------- 基本形狀 ---------- */
const M = (geo, mat) => new THREE.Mesh(geo, mat);
const at = (o, x = 0, y = 0, z = 0, ry = 0) => { o.position.set(x, y, z); o.rotation.y = ry; return o; };
const G = (...c) => { const g = new THREE.Group(); c.flat().forEach(o => o && g.add(o)); return g; };
function box(w, h, d, mat, x = 0, y = 0, z = 0) { return at(M(new THREE.BoxGeometry(w, h, d), mat), x, y + h / 2, z); }
function cyl(rt, rb, h, mat, x = 0, y = 0, z = 0, seg = 16) { return at(M(new THREE.CylinderGeometry(rt, rb, h, seg), mat), x, y + h / 2, z); }
function ball(r, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) { const m = at(M(new THREE.SphereGeometry(r, 14, 10), mat), x, y, z); m.scale.set(sx, sy, sz); return m; }
/** 不規則岩塊／樹冠：把球面沿法線用雜訊推擠，並依高度上頂點色 */
function lump(r, mat, seed = 1, { detail = 2, sy = 1, amp = .32, top = 0xffffff, bottom = 0x999999, freq = 1.1 } = {}) {
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position, v = new THREE.Vector3(), col = new Float32Array(p.count * 3), ct = new THREE.Color(top), cb = new THREE.Color(bottom), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = fbm3(v.x * freq / r + seed, v.y * freq / r - seed * .7, v.z * freq / r + seed * 1.3), k = 1 - amp + amp * 2 * n;
    p.setXYZ(i, v.x * k, v.y * k * sy, v.z * k); c.copy(cb).lerp(ct, THREE.MathUtils.clamp(.5 + v.y / r * .5 + (n - .5) * .6, 0, 1)); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return M(g, mat); }
const rock = (r, seed, o = {}) => lump(r, MAT.rock, seed, { top: 0xe6dcc6, bottom: 0x6f6657, amp: .34, ...o });
const bush = (r, seed, o = {}) => lump(r, MAT.leaf, seed, { top: seed % 2 ? 0x7fb45a : 0x5f9c47, bottom: 0x2c5a2a, amp: .28, freq: 1.6, ...o });

/** 闊葉樹 */
export function tree(h = 3.5, r = 1.8, seed = 1) { const g = G(cyl(.2, .34, h, MAT.trunk, 0, 0, 0, 8));
  for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283 + seed, rr = r * (.62 + .3 * hash(i, seed)); g.add(at(bush(rr, i + seed * 3, { sy: .8 }), Math.cos(a) * r * .55, h + .2 + hash(seed, i) * .7, Math.sin(a) * r * .55)); }
  g.add(at(bush(r * .85, seed + 9, { sy: .85 }), 0, h + r * .55, 0)); return g; }
/** 椰子樹 */
export function palm(h = 5, seed = 1) { const lean = (hash(seed, 2) - .5) * 1.4, pts = [0, .33, .66, 1].map(t => new THREE.Vector3(lean * t * t, h * t, lean * .4 * t * t));
  const g = G(M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, .16, 6), MAT.trunk)), top = pts[3];
  for (let i = 0; i < 8; i++) { const L = 2.1 + hash(i, seed) * .7, fg = new THREE.PlaneGeometry(.62, L, 1, 6), p = fg.attributes.position;
    for (let k = 0; k < p.count; k++) { const t = p.getY(k) / L + .5; p.setXYZ(k, p.getX(k) * (1 - t * .75), -1.1 * t * t * L * .5, t * L); }
    fg.computeVertexNormals(); const f = at(M(fg, MAT.frond), top.x, top.y, top.z, i / 8 * 6.283 + seed); f.rotation.x = -.18 - hash(i, seed + 5) * .3; f.rotation.order = 'YXZ'; g.add(f); }
  g.add(ball(.16, MAT.trunk, top.x + .15, top.y - .15, top.z), ball(.16, MAT.trunk, top.x - .12, top.y - .2, top.z + .1)); return g; }
/** 台式廟宇屋頂：屋面下凹、屋脊兩端翹起（燕尾） */
function roof(w, d, h, mat, ridge = MAT.red) { const geo = new THREE.PlaneGeometry(w, d, 14, 10), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const u = p.getX(i) / (w / 2), v = p.getY(i) / (d / 2), a = Math.min(Math.abs(v), 1);
    p.setXYZ(i, p.getX(i) * (1 + .06 * a), h * Math.pow(1 - a, 1.35) + .38 * u * u * (1 - a * .4) + .12 * a * a, p.getY(i) * 1.06); }
  geo.computeVertexNormals(); const g = G(M(geo, mat));
  const rp = []; for (let i = 0; i <= 14; i++) { const u = i / 7 - 1; rp.push(new THREE.Vector3(u * w * .56, h + .12 + .38 * u * u + Math.pow(Math.abs(u), 5) * .9, 0)); }
  g.add(M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rp), 28, .13, 6), ridge));
  for (const s of [-1, 1]) for (const z of [-1, 1]) { const e = []; for (let i = 0; i <= 6; i++) { const t = i / 6; e.push(new THREE.Vector3(s * w / 2 * (1 + .06 * t), h * Math.pow(1 - t, 1.35) + .38 * (1 - t * .4) + .12 * t * t + .05, z * d / 2 * t * 1.06)); }
    g.add(M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(e), 10, .09, 5), ridge)); }
  g.add(ball(.2, MAT.gold, 0, h + .32, 0)); return g; }
/** 多邊形亭子屋頂（翹角） */
function pagodaRoof(r, h, n, mat) { const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(.08 + r * Math.pow(t, .8), h * (1 - t) * (1 - t) + .22 * Math.pow(t, 6))); }
  const m = M(new THREE.LatheGeometry(pts, n), mat); m.rotation.y = Math.PI / n; return m; }
function umbrella(mat, r = 1.5, h = 2.5) { const c = M(new THREE.ConeGeometry(r, .6, 16, 1, true), mat); c.position.y = h; return G(cyl(.05, .05, h, MAT.metal, 0, 0, 0, 6), c); }
function lanterns(x0, x1, y, z, n) { const g = G(); for (let i = 0; i < n; i++) { const t = i / (n - 1); g.add(ball(.2, MAT.lantern, x0 + (x1 - x0) * t, y - Math.sin(t * Math.PI) * .35, z, 1, 1.2, 1)); } return g; }
function stall(mat) { return G(box(1.9, .9, 1.2, MAT.wood), at(M(new THREE.PlaneGeometry(2.3, 1.7), mat), 0, 2.15, .25).rotateX(-1.25), cyl(.04, .04, 2.2, MAT.metal, -.95, 0, .55, 5), cyl(.04, .04, 2.2, MAT.metal, .95, 0, .55, 5), box(.5, .25, .4, MAT.coral, -.4, .9, 0), box(.5, .25, .4, MAT.yellow, .35, .9, 0)); }
function person(shirt, x, z, ry = 0) { return at(G(cyl(.16, .2, .8, MAT.navy, 0, 0, 0, 8), cyl(.2, .17, .6, shirt, 0, .8, 0, 8), ball(.17, MAT.skinTone, 0, 1.58, 0)), x, 0, z, ry); }

/** 船：俯視輪廓擠出，船艏尖、船底內收 */
function hull(len, beam, depth, mat) { const s = new THREE.Shape(), L = len / 2, B = beam / 2; s.moveTo(-L, -B * .82); s.lineTo(L * .35, -B); s.quadraticCurveTo(L * .85, -B * .7, L, 0); s.quadraticCurveTo(L * .85, B * .7, L * .35, B); s.lineTo(-L, B * .82); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: .06, bevelThickness: .06, bevelSegments: 2, curveSegments: 8 }); geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const k = .62 + .38 * THREE.MathUtils.clamp(p.getY(i) / depth, 0, 1); p.setZ(i, p.getZ(i) * k); p.setX(i, p.getX(i) > 0 ? p.getX(i) * (.86 + .14 * k) : p.getX(i)); }
  geo.computeVertexNormals(); return M(geo, mat); }
/* ---------- 交通船（東琉線那種雙層快艇）、機車 ---------- */
const winTex = n => { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#f7f7f3'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#16222e'; const w = 256 / n; for (let i = 0; i < n; i++) { g.beginPath(); g.roundRect(i * w + w * .13, 15, w * .74, 28, 5); g.fill(); }
  g.fillStyle = 'rgba(160,215,240,.35)'; for (let i = 0; i < n; i++) g.fillRect(i * w + w * .13, 15, w * .74, 9);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
/** 有一排窗戶的船艙：左右兩側與正面貼窗戶貼圖 */
function cabin(w, h, d, n, x, y, z) { const side = std({ map: winTex(n), roughness: .45 }), front = std({ map: winTex(Math.max(2, Math.round(n * d / w))), roughness: .45 });
  return at(M(new THREE.BoxGeometry(w, h, d), [front, MAT.white, MAT.white, MAT.white, side, side]), x, y + h / 2, z); }
export function ferryBoat(len = 9) { const b = len * .27, dk = len * .13 - .25, g = G(at(hull(len, b, len * .13, MAT.hull), 0, -.25, 0));
  g.add(at(hull(len * 1.004, b * 1.03, .16, MAT.coral), 0, dk - .34, 0), at(hull(len * 1.006, b * 1.04, .07, MAT.navy), 0, dk - .5, 0));          // 船身腰線
  g.add(box(len * .95, .1, b * .9, MAT.navy, -len * .02, dk - .04, 0));                                                                            // 主甲板
  const h1 = len * .1, h2 = len * .082;
  g.add(cabin(len * .6, h1, b * .82, 10, -len * .07, dk + .04, 0), box(len * .64, .09, b * .9, MAT.white, -len * .07, dk + .04 + h1, 0));          // 下層客艙＋上層甲板
  g.add(cabin(len * .34, h2, b * .62, 6, len * .0, dk + .13 + h1, 0), box(len * .4, .08, b * .7, MAT.navy, -len * .01, dk + .13 + h1 + h2, 0));    // 上層客艙＋屋頂
  const vis = box(len * .05, h2 * .7, b * .6, MAT.dark, len * .175, dk + .15 + h1, 0); vis.rotation.z = -.35; g.add(vis);                           // 駕駛艙斜窗
  const y2 = dk + .13 + h1;
  for (const sz of [-1, 1]) { g.add(box(len * .26, .03, .03, MAT.metal, -len * .3, y2 + .32, sz * b * .42)); for (let i = 0; i < 5; i++) g.add(box(.03, .32, .03, MAT.metal, -len * .42 + i * len * .06, y2, sz * b * .42));   // 後甲板欄杆
    const ring = M(new THREE.TorusGeometry(.2, .07, 6, 14), MAT.coral); ring.position.set(-len * .22, dk + h1 * .55, sz * (b * .41 + .03)); g.add(ring);                                                                  // 救生圈
    g.add(box(len * .1, len * .06, b * .12, MAT.coral, -len * .2, y2 + h2 + .08, sz * b * .2), box(len * .1, .06, b * .13, MAT.dark, -len * .2, y2 + h2 + .08 + len * .06, sz * b * .2)); }                               // 煙囪
  g.add(box(.04, .34, b * .88, MAT.metal, -len * .43, y2, 0), box(.04, .03, b * .88, MAT.metal, -len * .43, y2 + .32, 0));
  const my = y2 + h2 + .08; g.add(cyl(.045, .06, len * .12, MAT.metal, len * .04, my, 0, 6), box(.08, .05, .7, MAT.metal, len * .04, my + len * .09, 0), box(.5, .07, .14, MAT.white, len * .04, my + len * .125, 0), ball(.07, MAT.lamp, len * .04, my + len * .16, 0));   // 桅杆、雷達、桅燈
  const flag = M(new THREE.PlaneGeometry(.55, .34), std({ color: 0xd8322a, side: THREE.DoubleSide, roughness: .8 })); flag.position.set(-len * .47, y2 + .62, 0); g.add(cyl(.02, .02, .8, MAT.metal, -len * .44, y2, 0, 5), flag);
  g.add(box(len * .05, .05, b * .5, MAT.dark, len * .36, dk + .02, 0), cyl(.07, .07, .16, MAT.metal, len * .4, dk + .02, 0, 8));                    // 船頭絞盤
  g.userData.bob = true; return g; }
/** 機車（車頭朝 +x）＋戴安全帽的騎士；回傳的 userData.wheels 可以拿來轉輪子 */
export function scooter(body = MAT.coral) {
  const g = G(), wheels = [];
  for (const x of [-.62, .66]) { const w = M(new THREE.TorusGeometry(.25, .1, 8, 18), MAT.dark), hub = M(new THREE.CylinderGeometry(.12, .12, .16, 10), MAT.metal); hub.rotation.x = Math.PI / 2; const wg = G(w, hub); wg.position.set(x, .35, 0); g.add(wg); wheels.push(wg); }
  g.add(box(.72, .09, .36, MAT.dark, .02, .3, 0), box(.8, .3, .4, body, -.48, .38, 0), box(.5, .16, .36, body, -.5, .66, 0), box(.72, .1, .34, MAT.dark, -.42, .8, 0));       // 踏板、車身、坐墊
  const shield = box(.1, .66, .42, body, .5, .36, 0); shield.rotation.z = -.22; g.add(shield, box(.34, .06, .3, body, .68, .62, 0));                                              // 前擋板、前土除
  const col = cyl(.04, .04, .62, MAT.metal, .5, .62, 0, 6); col.rotation.z = -.22; g.add(col, box(.07, .07, .66, MAT.dark, .44, 1.2, 0), box(.2, .16, .26, body, .5, 1.06, 0), ball(.085, MAT.lamp, .61, 1.1, 0));   // 龍頭、把手、大燈
  for (const sz of [-1, 1]) g.add(cyl(.012, .012, .2, MAT.metal, .42, 1.22, sz * .28, 4), box(.02, .09, .12, MAT.dark, .42, 1.4, sz * .28));                                   // 後照鏡
  g.add(box(.06, .1, .22, MAT.lantern, -.9, .56, 0), box(.3, .04, .3, MAT.metal, -.78, .86, 0));                                                                                 // 尾燈、後貨架
  // 騎士
  const shirt = std({ color: 0x2ec4c9, roughness: .8 }), pants = std({ color: 0x33415a, roughness: .9 }), skin = std({ color: 0xe9b98f, roughness: .8 });
  const torso = box(.3, .56, .4, shirt, -.36, .86, 0); torso.rotation.z = -.12; g.add(torso);
  for (const sz of [-1, 1]) { const thigh = box(.44, .15, .15, pants, -.14, .84, sz * .13); const shin = box(.14, .46, .14, pants, .1, .4, sz * .14); const arm = box(.5, .11, .11, shirt, 0, 1.12, sz * .22); arm.rotation.z = -.32; arm.position.x = .08;
    g.add(thigh, shin, box(.24, .08, .13, MAT.dark, .14, .36, sz * .14), arm, ball(.07, skin, .4, 1.22, sz * .26)); }
  g.add(ball(.17, skin, -.3, 1.6, 0), at(M(new THREE.SphereGeometry(.215, 14, 10, 0, Math.PI * 2, 0, Math.PI * .62), MAT.white), -.31, 1.63, 0), box(.05, .1, .3, MAT.dark, -.12, 1.62, 0));   // 頭、安全帽、鏡片
  g.add(box(.26, .34, .3, std({ color: 0xf2bf32, roughness: .8 }), -.62, .98, 0));                                                                                              // 後背包
  g.userData.wheels = wheels; return g; }
function fishingBoat(len, color) { const b = len * .3, g = G(at(hull(len, b, len * .16, color), 0, -.2, 0), box(len * .98, .1, b * .92, MAT.red, 0, len * .16 - .22, 0));
  g.add(box(len * .26, len * .2, b * .6, MAT.white, -len * .22, len * .16 - .2, 0), box(len * .3, .08, b * .68, MAT.navy, -len * .22, len * .36 - .2, 0), cyl(.04, .04, len * .5, MAT.wood, len * .1, len * .1, 0, 5));
  const boom = cyl(.03, .03, len * .45, MAT.wood, 0, 0, 0, 5); boom.rotation.z = 1.1; boom.position.set(len * .28, len * .42, 0); g.add(boom); g.userData.bob = true; return g; }

/* ---------- 海龜 ---------- */
export function makeTurtle() {
  const sg = new THREE.SphereGeometry(1, 28, 18), p = sg.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const up = v.y > 0, a = Math.atan2(v.z, v.x), ring = Math.acos(THREE.MathUtils.clamp(v.y, -1, 1));
    const cell = Math.abs(Math.sin(a * 5 + (ring > .7 ? .6 : 0))) * Math.abs(Math.sin(ring * 4.2)), seam = Math.pow(1 - cell, 6);       // 盾片紋路：格線較深
    if (up) c.setHSL(.09 + .03 * hash(Math.floor(a * 1.6), Math.floor(ring * 2.7)), .42, .2 + .14 * cell + .05 * hash(i, 1)).lerp(new THREE.Color(0x191308), seam * .55); else c.set(0xd9c48e);
    col.set([c.r, c.g, c.b], i * 3); p.setXYZ(i, v.x * (1.18 - .16 * Math.max(0, -v.x)), (up ? v.y * .42 + .03 * cell : v.y * .16), v.z * .92); }
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3)); sg.computeVertexNormals();
  const skin = (geo) => { const q = geo.attributes.position, cc = new Float32Array(q.count * 3); for (let i = 0; i < q.count; i++) { const n = hash(Math.floor(q.getX(i) * 9), Math.floor(q.getZ(i) * 9)); c.setHSL(.11, .3, .26 + .22 * n); cc.set([c.r, c.g, c.b], i * 3); } geo.setAttribute('color', new THREE.BufferAttribute(cc, 3)); return M(geo, MAT.skin); };
  const g = G(M(sg, MAT.shell)), head = skin(new THREE.SphereGeometry(.3, 12, 10)); head.scale.set(1.35, .85, .9); head.position.set(1.42, .08, 0);
  const neck = skin(new THREE.CylinderGeometry(.2, .26, .5, 8)); neck.rotation.z = Math.PI / 2; neck.position.set(1.1, .04, 0);
  g.add(head, neck, ball(.045, MAT.dark, 1.62, .16, .2), ball(.045, MAT.dark, 1.62, .16, -.2), at(skin(new THREE.ConeGeometry(.1, .4, 6)), -1.25, 0, 0).rotateZ(1.57));
  const flip = (len, wid, x, z, side, back) => { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(len * .35, wid * .9, len, wid * .25); s.quadraticCurveTo(len * .8, -wid * .5, len * .3, -wid * .45); s.quadraticCurveTo(.05, -wid * .3, 0, 0);
    const fg = new THREE.ExtrudeGeometry(s, { depth: .06, bevelEnabled: false }); fg.rotateX(Math.PI / 2); fg.rotateY(side * (back ? 2.3 : 1.15)); const piv = new THREE.Group(); piv.add(skin(fg)); piv.position.set(x, -.02, z * side); return piv; };
  const fl = [flip(1.5, .55, .62, .72, 1), flip(1.5, .55, .62, .72, -1), flip(.7, .38, -.85, .55, 1, true), flip(.7, .38, -.85, .55, -1, true)]; g.add(...fl); g.userData.fl = fl; return g;
}

/* ---------- 地標 ---------- */
const beamMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
  vertexShader: `varying vec2 vUv; varying vec3 vN, vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec2 vUv; varying vec3 vN, vV; void main(){ float along = 1.0 - vUv.y; float edge = pow(max(abs(dot(normalize(vN), normalize(vV))), 1e-4), 1.4);
    float a = pow(max(1.0 - along, 0.0), 1.6) * (.16 + .5 * edge); gl_FragColor = vec4(vec3(1.0, .93, .68) * a, a); }` });
export const BUILD = {
  // 花瓶岩：上寬下窄的珊瑚礁岩，頂端長滿植物
  vase() { const prof = [[1.25, -1.2], [1.2, -.2], [.92, .5], [.7, 1.2], [.66, 2.0], [.86, 2.9], [1.5, 3.8], [2.2, 4.7], [2.55, 5.5], [2.45, 6.1], [1.7, 6.5], [0, 6.6]].map(([r, y]) => new THREE.Vector2(r, y));
    const geo = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(40), 40), p = geo.attributes.position, v = new THREE.Vector3(), col = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = fbm3(v.x * .9, v.y * 1.4, v.z * .9), n2 = fbm3(v.x * 3.1 + 5, v.y * 3.4, v.z * 3.1), k = .8 + .34 * n + .1 * n2 - .06 * Math.sin(v.y * 7 + n * 5);
      p.setXYZ(i, v.x * k * (1 + .12 * Math.sin(Math.atan2(v.z, v.x) * 2 + 1)), v.y, v.z * k);
      c.set(v.y < .6 ? 0x4b4539 : 0xbfb196).lerp(new THREE.Color(v.y < .6 ? 0x2f342c : 0x8d8069), n2).lerp(new THREE.Color(0xe9dfc8), Math.max(0, n - .55) * 1.6); col.set([c.r, c.g, c.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals(); const g = G(M(geo, MAT.rock));
    for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283, r = i % 3 ? 1.7 : .8; g.add(at(bush(.7 + hash(i, 3) * .5, i, { sy: .8 }), Math.cos(a) * r, 6.5 + hash(i, 1) * .45, Math.sin(a) * r)); }
    for (let i = 0; i < 5; i++) { const a = i * 1.3 + .4; g.add(at(bush(.4, i + 30, { sy: 1.6 }), Math.cos(a) * 1.9, 5.7, Math.sin(a) * 1.9)); }
    for (let i = 0; i < 7; i++) { const a = i * .9; g.add(at(rock(.6 + hash(i, 5) * .8, i + 20, { sy: .5 }), Math.cos(a) * (2.6 + hash(i, 6) * 1.6), -.5, Math.sin(a) * (2.6 + hash(i, 7) * 1.6))); } return g; },
  // 白燈塔：白色圓塔＋黑色燈籠頂，兩道光束慢慢轉
  lighthouse() { const g = G(cyl(2.9, 3.1, .35, MAT.stone, 0, 0, 0, 24));
    const tp = [[1.42, 0], [1.34, .5], [1.24, 3], [1.1, 6.6], [1.2, 7.1], [1.32, 7.3]].map(([r, y]) => new THREE.Vector2(r, y)); g.add(at(M(new THREE.LatheGeometry(tp, 28), MAT.white), 0, .35, 0));
    g.add(cyl(1.5, 1.5, .1, MAT.red, 0, .85, 0, 28), box(.62, 1.25, .12, MAT.dark, 0, .35, 1.36), box(.34, .5, .1, MAT.dark, 0, 3.3, 1.2), box(.34, .5, .1, MAT.dark, 0, 5.4, 1.12));
    g.add(cyl(1.72, 1.5, .22, MAT.dark, 0, 7.65, 0, 28)); const rail = M(new THREE.TorusGeometry(1.66, .035, 6, 32), MAT.dark); rail.rotation.x = Math.PI / 2; rail.position.y = 8.45; g.add(rail);
    for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; g.add(cyl(.03, .03, .6, MAT.dark, Math.cos(a) * 1.66, 7.87, Math.sin(a) * 1.66, 5)); }
    g.add(cyl(.86, .86, 1.25, MAT.glassWarm, 0, 7.87, 0, 16)); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; g.add(cyl(.035, .035, 1.25, MAT.dark, Math.cos(a) * .87, 7.87, Math.sin(a) * .87, 4)); }
    g.add(cyl(1.0, .92, .16, MAT.dark, 0, 9.12, 0, 16), at(M(new THREE.SphereGeometry(.96, 18, 10, 0, 6.283, 0, 1.571), MAT.dark), 0, 9.26, 0), ball(.15, MAT.dark, 0, 10.3, 0), cyl(.02, .02, .9, MAT.metal, 0, 10.35, 0, 4));
    const lamp = ball(.42, MAT.lamp, 0, 8.5, 0), beam = new THREE.Group(); beam.position.y = 8.5;
    for (const s of [0, Math.PI]) { const b = M(new THREE.CylinderGeometry(.22, 3.4, 34, 20, 1, true), beamMat); b.geometry.translate(0, -17, 0); b.rotation.set(0, s, Math.PI / 2 * 1.02); b.castShadow = false; b.userData.noShadow = true; beam.add(b); }
    const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); flare.position.y = 8.5; flare.scale.setScalar(5); flare.userData.noShadow = true;
    g.add(lamp, beam, flare); g.userData.beam = beam; g.userData.flare = flare;
    g.add(box(3.6, 1.9, 2.5, MAT.white, 3.6, 0, -.4), box(3.9, .18, 2.8, MAT.grey, 3.6, 1.9, -.4), box(.6, 1.2, .08, MAT.navy, 3.2, 0, .88), box(.7, .6, .08, MAT.glass, 4.5, .8, .88));
    g.add(at(tree(2.2, 1.2, 3), -3.4, 0, -1.5), at(bush(.8, 4, { sy: .7 }), 2, .3, 2.6), at(bush(.6, 6, { sy: .7 }), -2.4, .2, 2.2)); return g; },
  // 廟宇（碧雲寺、三隆宮）：石階平台、紅牆圓柱、雙層燕尾屋頂
  temple() { const g = G(box(11.5, .35, 9, MAT.stone), box(10, .3, 7.6, MAT.stone, 0, .35, -.2), box(4, .16, 1.2, MAT.stone, 0, 0, 4.9), box(3.6, .16, .8, MAT.stone, 0, .16, 4.7));
    g.add(box(8, 3, 4.8, MAT.red, 0, .65, -.9), box(8.1, .8, 4.9, MAT.white, 0, .65, -.9), box(1.5, 2.1, .1, MAT.redDark, 0, .65, 1.52), box(1.1, 1.8, .1, MAT.redDark, -2.4, .65, 1.52), box(1.1, 1.8, .1, MAT.redDark, 2.4, .65, 1.52), box(2.2, .5, .1, MAT.navy, 0, 2.9, 1.54), box(1.9, .32, .12, MAT.gold, 0, 2.99, 1.56));
    for (const x of [-3.9, -1.35, 1.35, 3.9]) g.add(cyl(.2, .22, 3, MAT.red, x, .65, 2.5, 12), cyl(.3, .3, .2, MAT.stone, x, .65, 2.5, 12), cyl(.28, .2, .22, MAT.gold, x, 3.45, 2.5, 12));
    g.add(box(9, .35, .3, MAT.redDark, 0, 3.65, 2.5), at(roof(10.4, 7.6, 2.1, MAT.tile), 0, 3.9, 0), box(5.6, 1.5, 3, MAT.red, 0, 5.2, -.9), at(roof(7, 4.6, 1.6, MAT.tile), 0, 6.5, -.9));
    for (const x of [-2.6, 2.6]) g.add(at(lump(.3, MAT.leaf, x + 5, { top: 0x39a86b, bottom: 0x1f6f4a, sy: 1.4 }), x, 8.45, -.9), at(lump(.25, MAT.gold, x + 8, { top: 0xf1c654, bottom: 0xa87916 }), x * 1.75, 6.5, 0));
    g.add(cyl(.55, .4, .7, MAT.gold, 0, .65, 3.5, 12), cyl(.62, .62, .1, MAT.dark, 0, 1.35, 3.5, 12), at(pagodaRoof(.8, .5, 6, MAT.gold), 0, 1.95, 3.5), cyl(.04, .04, .5, MAT.gold, -.4, 1.4, 3.5, 4), cyl(.04, .04, .5, MAT.gold, .4, 1.4, 3.5, 4));
    for (const x of [-4.6, 4.6]) g.add(box(.6, .7, .6, MAT.stone, x, .35, 3.6), at(rock(.4, x, { top: 0xd8d4c8, bottom: 0x8a877e, amp: .18 }), x, 1.4, 3.6));
    g.add(lanterns(-4.4, 4.4, 3.5, 2.9, 9)); return g; },
  // 東隆宮：金色牌樓＋正殿
  gate() { const g = G(box(14, .3, 4, MAT.stone));
    for (const x of [-5.6, -2.3, 2.3, 5.6]) g.add(cyl(.42, .46, 6.4, MAT.red, x, .3, 0, 14), box(1.3, .7, 1.3, MAT.stone, x, .3, 0), cyl(.5, .42, .3, MAT.gold, x, 6.4, 0, 14));
    g.add(box(12.6, .6, 1, MAT.gold, 0, 5.3, 0), box(12.6, .45, .9, MAT.red, 0, 4.55, 0), box(5.2, .6, 1, MAT.gold, 0, 6.7, 0), box(2.6, 1.1, .2, MAT.navy, 0, 5.55, .55), box(2.2, .75, .22, MAT.gold, 0, 5.72, .57));
    g.add(at(roof(6.4, 3, 1.5, MAT.tileGold, MAT.gold), 0, 7.5, 0)); for (const x of [-4.1, 4.1]) g.add(at(roof(4.6, 2.6, 1.2, MAT.tileGold, MAT.gold), x, 6.1, 0));
    for (const x of [-5.6, 5.6]) g.add(at(roof(2.2, 2, .8, MAT.tileGold, MAT.gold), x * 1.12, 5, 0));
    const hall = G(box(12, .5, 7, MAT.stone), box(9.5, 3.2, 5, MAT.red, 0, .5, 0), at(roof(11.6, 7.2, 2.2, MAT.tileGold, MAT.gold), 0, 3.9, 0), box(6, 1.3, 3, MAT.red, 0, 5.1, 0), at(roof(7.4, 4.4, 1.6, MAT.tileGold, MAT.gold), 0, 6.3, 0));
    for (const x of [-4, -1.4, 1.4, 4]) hall.add(cyl(.22, .22, 3.2, MAT.gold, x, .5, 3, 10)); g.add(at(hall, 0, 0, -9)); g.add(lanterns(-5.2, 5.2, 4.3, .3, 11)); return g; },
  // 觀景亭（落日亭、旭日亭）
  pavilion() { const g = G(cyl(3.1, 3.3, .45, MAT.stone, 0, 0, 0, 6), cyl(3.5, 3.5, .12, MAT.stone, 0, 0, 0, 6));
    for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283 + .5236, x = Math.cos(a) * 2.35, z = Math.sin(a) * 2.35; g.add(cyl(.15, .17, 2.9, MAT.red, x, .45, z, 10));
      if (i !== 1) { const a2 = (i + 1) / 6 * 6.283 + .5236, b = box(2.3, .12, .28, MAT.wood); b.position.set((x + Math.cos(a2) * 2.35) / 2, 1.05, (z + Math.sin(a2) * 2.35) / 2); b.rotation.y = -(a + a2) / 2 + Math.PI / 2; g.add(b); } }
    g.add(cyl(2.7, 2.7, .22, MAT.redDark, 0, 3.3, 0, 6), at(pagodaRoof(3.7, 1.9, 6, MAT.tile), 0, 3.5, 0), cyl(.9, 1.2, .5, MAT.redDark, 0, 5.1, 0, 6), at(pagodaRoof(1.9, 1.2, 6, MAT.tile), 0, 5.5, 0), ball(.2, MAT.gold, 0, 6.85, 0), cyl(.05, .1, .5, MAT.gold, 0, 6.9, 0, 6));
    g.add(at(person(MAT.coral, 0, 0), .6, .45, .4, .8), at(palm(4.5, 2), -4.2, 0, 1), at(bush(.8, 2, { sy: .7 }), 3.6, .3, -2)); return g; },
  // 珊瑚礁洞穴（美人洞、烏鬼洞、龍蝦洞）
  cave() { const g = G(); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283, r = 1.7 + hash(i, 7) * 1.5; g.add(at(rock(r, i + 3, { sy: .9 }), Math.cos(a) * 3.3, .7 + hash(i, 2) * .9, Math.sin(a) * 2.6 - .8)); }
    const arc = M(new THREE.TorusGeometry(2.2, 1.15, 10, 20, Math.PI), MAT.rock), ap = arc.geometry.attributes.position, col = new Float32Array(ap.count * 3);
    for (let i = 0; i < ap.count; i++) { const n = fbm3(ap.getX(i), ap.getY(i), ap.getZ(i)); ap.setXYZ(i, ap.getX(i) * (.9 + .25 * n), ap.getY(i) * (.9 + .3 * n), ap.getZ(i) * (.8 + .5 * n)); col.set([.55 + .3 * n, .5 + .28 * n, .42 + .24 * n], i * 3); }
    arc.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3)); arc.geometry.computeVertexNormals(); arc.position.set(0, 0, 2); g.add(arc, at(M(new THREE.CircleGeometry(1.5, 18, 0, Math.PI), MAT.cave), 0, 0, 2.35));
    for (let i = 0; i < 7; i++) g.add(at(bush(.7 + hash(i, 4) * .6, i + 11, { sy: .7 }), (hash(i, 5) - .5) * 7, 2.7 + hash(i, 6) * 1.2, (hash(i, 8) - .5) * 4 - .8));
    g.add(at(tree(2.4, 1.4, 4), -3.2, 1.8, -1.8), at(box(1.6, .08, .9, MAT.wood), 0, .05, 4.2), cyl(.05, .05, 1, MAT.wood, -.8, 0, 4.6, 5), cyl(.05, .05, 1, MAT.wood, .8, 0, 4.6, 5), at(person(MAT.teal, 0, 0), .2, .1, 4.2, 3)); return g; },
  // 山豬溝：礁岩上的原始林
  forest() { const g = G(); for (let i = 0; i < 7; i++) { const a = i / 7 * 6.283, r = 2 + hash(i, 4) * 3; g.add(at(tree(3 + hash(i, 1) * 2.2, 1.7 + hash(i, 2), i), Math.cos(a) * r, 0, Math.sin(a) * r)); }
    for (let i = 0; i < 5; i++) g.add(at(rock(1 + hash(i, 8), i + 30, { sy: .8, top: 0xb9b49a, bottom: 0x4c4a3d }), (hash(i, 9) - .5) * 8, .5, (hash(i, 10) - .5) * 8));
    for (let i = 0; i < 6; i++) g.add(cyl(.03, .03, 2.6, MAT.trunk, (hash(i, 11) - .5) * 6, 1.2, (hash(i, 12) - .5) * 6, 4)); g.add(box(3, .08, .8, MAT.wood, 0, .1, 4)); return g; },
  // 百年老榕樹
  banyan() { const g = G(cyl(.7, 1.1, 3.4, MAT.trunk, 0, 0, 0, 9)); for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283; g.add(cyl(.22, .34, 3.2, MAT.trunk, Math.cos(a) * .9, 0, Math.sin(a) * .9, 6)); const br = cyl(.16, .3, 3.4, MAT.trunk, 0, 0, 0, 6); br.position.set(Math.cos(a) * 1.6, 3.9, Math.sin(a) * 1.6); br.rotation.set(Math.sin(a) * .9, 0, -Math.cos(a) * .9); g.add(br); }
    for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283 + .3, r = 2.4 + hash(i, 3) * 1.6; g.add(at(bush(2 + hash(i, 4) * .9, i + 2, { sy: .7 }), Math.cos(a) * r, 5.4 + hash(i, 5) * .8, Math.sin(a) * r)); } g.add(at(bush(2.8, 19, { sy: .75 }), 0, 6.4, 0));
    for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283 + hash(i, 1), r = 1.8 + hash(i, 2) * 2.4; g.add(cyl(.035, .05, 4.6, MAT.trunk, Math.cos(a) * r, 0, Math.sin(a) * r, 4)); } g.add(at(person(MAT.yellow, 0, 0), 2.4, 0, 2.2, 2)); return g; },
  // 沙灘：陽傘、躺椅、SUP 板、椰子樹
  beach() { const g = G(); [[MAT.umbA, -3, .5], [MAT.umbB, .2, -1.2], [MAT.umbC, 3.4, .6]].forEach(([m, x, z], i) => { g.add(at(umbrella(m), x, 0, z)); const ch = box(1.5, .14, .55, MAT.white, x + .5, .22, z + .9); ch.rotation.y = .3 * (i - 1); g.add(ch, box(.5, .14, .55, MAT.white, x - .3, .42, z + .75)); });
    [[MAT.coral, -2.2, 4.4, .4], [MAT.yellow, 1.4, 4.8, -.2], [MAT.teal, 4.2, 3.8, .7]].forEach(([m, x, z, r]) => { const b = at(M(new THREE.CapsuleGeometry(.38, 2.6, 3, 10), m), x, .08, z, r); b.rotation.z = Math.PI / 2; b.scale.set(1, 1, .16); b.rotation.order = 'YZX'; g.add(b); });
    g.add(at(palm(5.2, 1), -5, 0, -2), at(palm(4.4, 3), 5.2, 0, -2.4), at(palm(4.8, 5), -1, 0, -3.4), at(person(MAT.coral, 0, 0), -1.2, 0, 2.6, .6), at(person(MAT.teal, 0, 0), 2.2, 0, 2.2, -2)); return g; },
  // 觀光港：交通船、候船室
  harbor() { const g = G(at(ferryBoat(8), 1.5, 0, 3.5, .15), at(ferryBoat(6.5), -4.5, 0, 4.6, -.1));
    g.add(box(5, 2.2, 3, MAT.white, -2.5, 0, -2.2), box(5.6, .25, 3.6, MAT.tileBlue, -2.5, 2.2, -2.2), box(4.4, 1.2, .08, MAT.glass, -2.5, .5, -.68), box(2.4, .5, .1, MAT.navy, -2.5, 2.5, -.5), cyl(.06, .06, 4, MAT.metal, 2.2, 0, -2, 6), box(1.1, .7, .04, MAT.coral, 2.75, 3.2, -2));
    for (let i = 0; i < 4; i++) g.add(cyl(.16, .2, .5, MAT.dark, -6 + i * 3.2, 0, 1.4, 8)); g.add(at(person(MAT.yellow, 0, 0), .5, 0, -.2, 1), at(person(MAT.coral, 0, 0), 1.2, 0, .3, 2.6)); return g; },
  // 漁港：彩色漁船、魚市棚
  fishport() { const g = G(at(fishingBoat(5, MAT.blue), 2.2, 0, 2.6, .35), at(fishingBoat(4.4, MAT.teal), -2.2, 0, 3.4, -.25), at(fishingBoat(4.8, MAT.navy), .4, 0, 6, .1));
    g.add(box(6, .2, 3.4, MAT.stone, -1.5, 0, -2.5), at(roof(6.6, 4, .9, MAT.tileGrey, MAT.dark), -1.5, 2.3, -2.5)); for (const [x, z] of [[-4.2, -4], [1.2, -4], [-4.2, -1], [1.2, -1]]) g.add(cyl(.1, .1, 2.3, MAT.metal, x, .2, z, 6));
    for (let i = 0; i < 5; i++) g.add(box(.7, .35, .5, i % 2 ? MAT.teal : MAT.coral, -3.4 + i * .95, .2, -2.3 + (i % 2) * .5)); g.add(at(person(MAT.navy, 0, 0), .2, .2, -2.2, 1.5)); return g; },
  // 市區美食街：攤位與燈籠
  town() { const g = G(); const cols = [MAT.umbA, MAT.umbB, MAT.umbC]; for (let i = 0; i < 4; i++) g.add(at(stall(cols[i % 3]), -4.2 + i * 2.8, 0, -1.2), at(stall(cols[(i + 1) % 3]), -4.2 + i * 2.8, 0, 2.4, Math.PI));
    for (const x of [-6, 6]) g.add(cyl(.07, .07, 3.6, MAT.dark, x, 0, .6, 6)); g.add(lanterns(-6, 6, 3.5, .6, 12), at(person(MAT.coral, 0, 0), -1.5, 0, .6, 1.2), at(person(MAT.teal, 0, 0), 1.2, 0, .5, -1.4), at(person(MAT.yellow, 0, 0), 3.4, 0, .8, 2.2)); return g; },
  street() { const g = BUILD.town(); g.add(lanterns(-6, 6, 3.2, -1.8, 10)); return g; },
  // 華僑市場：長棚魚市
  market() { const g = G(box(13, .25, 7.5, MAT.stone)); for (const z of [-2, 2]) g.add(at(roof(13, 4.2, 1.1, MAT.tileBlue, MAT.white), 0, 3.1, z));
    for (let i = 0; i < 5; i++) for (const z of [-3.6, 0, 3.6]) g.add(cyl(.12, .12, 2.9, MAT.metal, -6 + i * 3, .25, z, 6));
    for (let i = 0; i < 6; i++) for (const z of [-2, 2]) g.add(box(1.5, .7, 1.1, MAT.white, -5 + i * 2, .25, z), box(1.3, .14, .9, [MAT.coral, MAT.teal, MAT.glass][i % 3], -5 + i * 2, .95, z));
    g.add(box(4, .9, .1, MAT.navy, 0, 3.3, 3.95), box(3.5, .55, .12, MAT.gold, 0, 3.47, 3.97), at(person(MAT.coral, 0, 0), -2, .25, 0, 1), at(person(MAT.yellow, 0, 0), 2.4, .25, .2, -1)); return g; },
  // 極之宿：白色度假別墅＋泳池
  villa() { const g = G(box(8.4, .2, 6.5, MAT.stone)), f = (w, h, d, x, y, z) => { const b = box(w, h, d, [MAT.white, MAT.white, MAT.white, MAT.white, FACADE.villa, MAT.white], x, y, z); return b; };
    g.add(f(7.6, 2.6, 4.2, 0, .2, -1), f(5.6, 2.4, 3.8, -.9, 2.8, -1.1), box(8, .18, 4.6, MAT.grey, 0, 2.8, -1), box(6, .18, 4.2, MAT.grey, -.9, 5.2, -1.1), box(1.8, .1, 4, MAT.wood, 2.9, 2.98, -1), box(.06, .9, 4, MAT.glass, 3.75, 2.98, -1));
    g.add(box(5, .12, 2.1, MAT.pool, -.8, .2, 2.3), box(5.4, .1, 2.5, MAT.cream, -.8, .16, 2.3), at(umbrella(MAT.umbB, 1.2, 2.2), 3, .2, 2.4), box(1.4, .12, .5, MAT.white, 3, .42, 3.3), at(palm(4.6, 7), -4.6, 0, 2.2), at(palm(4, 9), 4.8, 0, -2.6)); return g; },
  // 濱灣文旅：東港的白色旅館
  hotel2() { const g = G(box(8, .2, 5.5, MAT.stone), box(7, 6.6, 4.4, [MAT.white, MAT.white, MAT.white, MAT.white, FACADE.hotel, MAT.white], 0, .2, 0), box(7.3, .25, 4.7, MAT.dark, 0, 6.8, 0), box(2, .9, 1.6, MAT.white, 1.8, 7.05, -.6));
    for (let i = 0; i < 4; i++) g.add(box(6.8, .08, .5, MAT.grey, 0, 1.5 + i * 1.32, 2.4)); g.add(box(3, .1, 1.4, MAT.navy, 0, 1.45, 2.9), box(2, .5, .1, MAT.gold, 0, 5.9, 2.26), at(palm(4, 4), -4.6, 0, 2), at(palm(3.6, 6), 4.6, 0, 2.2)); return g; },
  // 海洋館：諾亞方舟造型
  ark() { const s = new THREE.Shape(); s.moveTo(-6.2, 2.8); s.lineTo(6.6, 2.8); s.quadraticCurveTo(5.6, .2, 3.6, 0); s.lineTo(-3.8, 0); s.quadraticCurveTo(-5.6, .2, -6.2, 2.8);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 4.2, bevelEnabled: true, bevelSize: .15, bevelThickness: .15, bevelSegments: 2 }); geo.translate(0, 0, -2.1); const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (.6 + .4 * Math.min(1, p.getY(i) / 2.8)) * (1 - .25 * Math.pow(Math.abs(p.getX(i)) / 6.4, 2))); geo.computeVertexNormals();
    const g = G(M(geo, MAT.wood), box(12.6, .14, 4.3, MAT.trunk, .2, 2.8, 0), box(7.4, 2.1, 3, MAT.cream, 0, 2.9, 0), at(roof(8.2, 3.8, 1.2, MAT.tile, MAT.redDark), 0, 5, 0));
    for (let i = 0; i < 6; i++) g.add(box(.7, .7, .06, MAT.glass, -3 + i * 1.2, 3.6, 1.53)); g.add(box(1, 1.5, .08, MAT.trunk, -5, 0, 2.2), at(palm(4, 8), 7, 0, 2), at(bush(.8, 12, { sy: .7 }), -6.5, .3, 2.4)); return g; },
  // 海景咖啡
  cafe() { const g = G(box(6.6, .18, 5.4, MAT.wood), box(4.2, 2.5, 3, MAT.cream, 0, .18, -1), box(3.8, 1.7, .08, MAT.glass, 0, .5, .52), box(4.8, .22, 3.6, MAT.wood, 0, 2.68, -1), box(2.2, .5, .08, MAT.navy, 0, 2.35, .56));
    [[-2, 1.7, MAT.umbA], [.2, 2, MAT.umbB], [2.3, 1.6, MAT.umbC]].forEach(([x, z, m]) => g.add(at(umbrella(m, 1, 2), x, .18, z), cyl(.4, .4, .06, MAT.white, x, .9, z, 10), cyl(.04, .04, .72, MAT.metal, x, .18, z, 5)));
    g.add(at(person(MAT.coral, 0, 0), -1.3, .18, 1.9, 1.2), at(palm(4.2, 11), -4, 0, -1.4), at(bush(.6, 14, { sy: .7 }), 3.4, .3, -1.6)); return g; },
  // 潮間帶礁岩
  reef() { const g = G(); for (let i = 0; i < 18; i++) { const r = .6 + hash(i, 1) * 1.3; g.add(at(rock(r, i + 40, { sy: .32, top: 0xcfc4a8, bottom: 0x4d4a40 }), (hash(i, 2) - .5) * 13, .05, (hash(i, 3) - .5) * 9)); }
    for (let i = 0; i < 5; i++) { const pl = M(new THREE.CircleGeometry(.8 + hash(i, 6), 14), MAT.pool); pl.rotation.x = -Math.PI / 2; pl.position.set((hash(i, 7) - .5) * 10, .14, (hash(i, 8) - .5) * 7); g.add(pl); }
    g.add(at(person(MAT.yellow, 0, 0), 1, .1, 1, .5), at(person(MAT.coral, 0, 0), 1.9, .1, 1.5, 3.4)); return g; },
  // 紅番石、觀音石
  redrock() { const g = G(at(rock(2.3, 5, { detail: 3, sy: 1.5, top: 0xcdb898, bottom: 0x6b5a48 }), 0, 2.8, 0), at(rock(.9, 9, { top: 0xcdb898, bottom: 0x6b5a48 }), 0, 2.9, 1.9), at(rock(.5, 12, { top: 0xbfa98a, bottom: 0x5b4c3c }), 0, 1.6, 2.1));
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; g.add(at(bush(.75, i + 50, { sy: .8 }), Math.cos(a) * 1.4, 6.1 + hash(i, 3) * .4, Math.sin(a) * 1.1)); }
    g.add(at(rock(1.5, 17, { detail: 3, sy: 1.9, top: 0xb7b09c, bottom: 0x57534a }), 5.4, 2.2, 1), at(rock(.62, 19, { top: 0xb7b09c, bottom: 0x57534a }), 5.4, 5, 1.1)); for (let i = 0; i < 6; i++) g.add(at(rock(.6 + hash(i, 2) * .6, i + 60, { sy: .4 }), (hash(i, 4) - .3) * 9, .1, 2.5 + hash(i, 5) * 3)); return g; },
  // 梅花鹿園區
  deer() { const g = G(); for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283, a2 = (i + 1) / 16 * 6.283; g.add(cyl(.07, .07, 1.2, MAT.wood, Math.cos(a) * 5.2, 0, Math.sin(a) * 5.2, 5));
      if (i !== 3) { const r = box(2.05, .08, .06, MAT.wood); r.position.set((Math.cos(a) + Math.cos(a2)) * 2.6, .85, (Math.sin(a) + Math.sin(a2)) * 2.6); r.rotation.y = -(a + a2) / 2 + Math.PI / 2; g.add(r); } }
    for (let i = 0; i < 4; i++) { const d = G(ball(.5, MAT.deer, 0, 1.25, 0, 1.6, .85, .7), ball(.3, MAT.deerPale, -.1, 1.05, 0, 1.6, .6, .6)), stag = i === 0;
      const neck = cyl(.14, .2, .8, MAT.deer, 0, 0, 0, 8); neck.position.set(.78, 1.75, 0); neck.rotation.z = -.55; d.add(neck, ball(.2, MAT.deer, 1.08, 2.15, 0, 1.5, .9, .8), ball(.07, MAT.dark, 1.36, 2.12, 0), ball(.1, MAT.deerPale, -.82, 1.4, 0));
      for (const z of [-.16, .16]) { d.add(ball(.09, MAT.deer, .98, 2.36, z, .6, 1.4, .5)); if (stag) { const an = cyl(.025, .035, .7, MAT.deerPale, 0, 0, 0, 5); an.position.set(.95, 2.7, z * 1.6); an.rotation.set(z * 2, 0, .3); d.add(an, at(cyl(.02, .025, .3, MAT.deerPale, 0, 0, 0, 4), 1.05, 2.7, z * 2.4)); } }
      for (const [x, z] of [[-.55, -.2], [-.55, .2], [.55, -.2], [.55, .2]]) d.add(cyl(.06, .05, 1, MAT.deer, x, 0, z, 6));
      for (let k = 0; k < 7; k++) d.add(ball(.05, MAT.deerPale, (hash(k, i) - .5) * 1.2, 1.55 + hash(k, 2) * .1, (hash(k, 3) - .5) * .5));
      g.add(at(d, (hash(i, 1) - .5) * 6, 0, (hash(i, 2) - .5) * 6, hash(i, 3) * 6)); }
    g.add(at(tree(2.8, 1.5, 3), -2.8, 0, -2.6), at(tree(2.2, 1.2, 5), 3, 0, -3), box(1.4, .5, .7, MAT.wood, 3.2, 0, 2.6), at(person(MAT.teal, 0, 0), 5.9, 0, 1.2, -1.6)); return g; },
  // 大鵬灣海上教堂：白色尖頂禮拜堂＋長堤
  church() { const g = G(box(16, .3, 1.8, MAT.wood, -9, -.1, 0), box(8, .35, 6.5, MAT.wood, 0, -.1, 0)); for (let i = 0; i < 9; i++) for (const z of [-.8, .8]) g.add(cyl(.09, .09, 1.4, MAT.trunk, -16 + i * 1.9, -1.1, z, 5));
    const s = new THREE.Shape(); s.moveTo(-2.3, 0); s.lineTo(-2.3, 2.2); s.lineTo(0, 6.2); s.lineTo(2.3, 2.2); s.lineTo(2.3, 0); s.closePath(); const body = new THREE.ExtrudeGeometry(s, { depth: 5.6, bevelEnabled: false }); body.translate(0, 0, -2.8); body.rotateY(Math.PI / 2);
    g.add(at(M(body, MAT.white), 0, .25, 0)); for (const sgn of [-1, 1]) { const r = box(5.9, .14, 4.9, MAT.tileBlue); r.position.set(0, 4.3, sgn * 1.24); r.rotation.x = sgn * 1.05; g.add(r); }
    const w = new THREE.Shape(); w.moveTo(-.9, 0); w.lineTo(-.9, 1.8); w.lineTo(0, 3.6); w.lineTo(.9, 1.8); w.lineTo(.9, 0); w.closePath(); const win = at(M(new THREE.ShapeGeometry(w), MAT.glass), -2.82, .6, 0, -Math.PI / 2); g.add(win);
    g.add(box(.14, 1.6, .14, MAT.gold, 0, 6.3, 0), box(.14, .14, .8, MAT.gold, 0, 7.3, 0), box(.1, 1.1, .1, MAT.white, -3.9, .25, -3), box(.1, 1.1, .1, MAT.white, -3.9, .25, 3), at(person(MAT.coral, 0, 0), -5, .2, .2, 1.57), at(person(MAT.white, 0, 0), -5.6, .2, -.2, 1.57)); return g; },
  // 半潛艇
  semisub() { const g = G(at(hull(8, 2.4, 1.1, MAT.yellow), 0, -.3, 0), box(5, 1, 1.9, MAT.white, -.4, .8, 0), box(5.3, .12, 2.1, MAT.navy, -.4, 1.8, 0)); for (let i = 0; i < 5; i++) g.add(box(.7, .5, .06, MAT.glass, -2.4 + i, 1.05, .96), box(.7, .5, .06, MAT.glass, -2.4 + i, 1.05, -.96));
    g.add(cyl(.05, .05, 1.2, MAT.metal, -2, 1.9, 0, 5), box(.6, .4, .03, MAT.coral, -1.7, 2.7, 0)); g.userData.bob = true; return g; },
  // 浮潛：浮球、潛水旗、浮潛的人
  snorkel() { const g = G(); [[0, 0], [4, 2.4], [-3.4, 3]].forEach(([x, z], i) => g.add(ball(.5, i % 2 ? MAT.white : MAT.coral, x, .12, z)));
    [[1.6, -1.6, MAT.yellow], [2.6, -.9, MAT.coral], [-1.4, 1.4, MAT.teal]].forEach(([x, z, m], i) => { const pz = G(ball(.24, MAT.dark, 0, .1, 0), ball(.4, m, -.5, .02, 0, 1.6, .5, .9), cyl(.03, .03, .45, MAT.coral, .1, .2, .14, 5)); g.add(at(pz, x, 0, z, i * 2.1)); });
    g.add(cyl(.04, .04, 1.6, MAT.metal, 0, .4, 0, 5), box(.8, .55, .03, MAT.red, .42, 1.5, 0), box(.8, .14, .04, MAT.white, .42, 1.7, 0)); const b = at(hull(5, 1.7, .7, MAT.hull), -5, -.2, -1.5, .5); b.userData.bob = true; g.add(b); g.userData.bob = true; return g; }
};
