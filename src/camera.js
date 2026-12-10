/**
 * 小琉球 3D 互動旅遊手冊：地圖式攝影機控制
 *
 * 操作方式比照一般地圖 App：
 *   單指／滑鼠左鍵拖曳   → 平移（手指抓住的地面點會一直跟著手指）＋放開後的慣性滑行
 *   雙指捏合／滾輪       → 以手指或游標所在的地面點為中心縮放
 *   雙指旋轉             → 旋轉地圖
 *   雙指同向上下滑       → 調整俯仰角
 *   滑鼠右鍵（或 Ctrl／Shift＋左鍵）拖曳 → 旋轉＋俯仰
 *   雙擊／雙點           → 放大
 *   方向鍵平移、＋／－ 縮放
 *
 * 狀態只有五個數字：target（看著的地面點）、dist（距離）、theta（方位角，0 = 北朝上）、phi（俯仰，0 = 正上方俯視）。
 */
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

export class MapCamera {
  constructor(camera, dom, { heightAt = () => 0, bounds = null, minDist = 6, maxDist = 4200, maxPhi = 1.36 } = {}) {
    Object.assign(this, { camera, dom, heightAt, bounds, minDist, maxDist, maxPhi });
    this.target = new THREE.Vector3(); this.dist = 600; this.theta = 0; this.phi = 0.85;
    this.vel = new THREE.Vector3();            // 平移慣性（單位／秒）
    this.zoomGoal = null; this.zoomAnchor = null;   // 平滑縮放：目標距離與錨點（螢幕座標）
    this.onStart = null;                       // 使用者開始操作時呼叫（用來中斷飛行動畫）
    this.enabled = true; this.moved = false; this.spin = 0;      // spin：持續旋轉速度（弧度／秒），給畫面上的旋轉按鈕用
    this._ptr = new Map(); this._ray = new THREE.Raycaster(); this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._v = new THREE.Vector3(); this._g = null; this._last = []; this._gesture = null; this._tap = { t: 0, x: 0, y: 0 };
    const o = { passive: false };
    dom.addEventListener('pointerdown', e => this._down(e), o); dom.addEventListener('pointermove', e => this._move(e), o);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) dom.addEventListener(t, e => this._up(e), o);
    dom.addEventListener('wheel', e => this._wheel(e), o); dom.addEventListener('contextmenu', e => e.preventDefault());
    // 右鍵拖曳旋轉時，放開的位置可能在標籤或面板上 → 整頁都不要跳出右鍵選單
    addEventListener('contextmenu', e => { if (performance.now() - this._rdrag < 400) e.preventDefault(); }, true); this._rdrag = -1e9;
    dom.addEventListener('dblclick', e => { e.preventDefault(); this.zoomBy(.5, e.clientX, e.clientY); });
    dom.addEventListener('keydown', e => this._key(e));
    this.apply();
  }

  /* ---------- 幾何 ---------- */
  apply() {
    const { camera: c, target: t } = this, sp = Math.sin(this.phi), cp = Math.cos(this.phi);
    c.position.set(t.x + this.dist * sp * Math.sin(this.theta), t.y + this.dist * cp, t.z + this.dist * sp * Math.cos(this.theta));
    c.up.set(0, 1, 0); if (this.phi < 1e-3) c.up.set(-Math.sin(this.theta), 0, -Math.cos(this.theta));   // 正俯視時避免 lookAt 退化
    c.lookAt(t); c.updateMatrixWorld();
  }
  /** 螢幕座標 → 地面（y = target.y 的水平面）上的點；看向天空時回傳 null */
  ground(cx, cy) {
    const r = this.dom.getBoundingClientRect(); this._v.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1, .5);
    this._ray.setFromCamera(this._v, this.camera); this._plane.constant = -this.target.y;
    const p = this._ray.ray.intersectPlane(this._plane, new THREE.Vector3());
    if (!p) return null;
    const d = p.clone().sub(this.target); d.y = 0; const lim = this.dist * 6 + 40;       // 接近地平線時不要一下子拉太遠
    if (d.length() > lim) p.copy(this.target).add(d.setLength(lim));
    return p;
  }
  /** 讓地面點 g 回到螢幕座標 (cx,cy) 底下：平移 target 補上差值 */
  _pin(g, cx, cy) { this.apply(); const p = this.ground(cx, cy); if (p && g) { this.target.x += g.x - p.x; this.target.z += g.z - p.z; } }
  _begin() { this.vel.set(0, 0, 0); this.zoomGoal = null; this.onStart && this.onStart(); }

  /* ---------- 指標事件 ---------- */
  _down(e) {
    if (!this.enabled) return;
    this.dom.setPointerCapture?.(e.pointerId); this._ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button, mod: e.ctrlKey || e.shiftKey || e.metaKey || e.altKey });
    this._begin(); this.moved = false; this._last.length = 0;
    if (this._ptr.size === 1) this._g = this.ground(e.clientX, e.clientY);
    else if (this._ptr.size === 2) this._startGesture();
  }
  _startGesture() {
    const [a, b] = [...this._ptr.values()];
    this._gesture = { mode: null, d0: Math.hypot(b.x - a.x, b.y - a.y), a0: Math.atan2(b.y - a.y, b.x - a.x), ax: a.x, ay: a.y, bx: b.x, by: b.y,
      d: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x), cy: (a.y + b.y) / 2 };
    this._g = this.ground((a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  _move(e) {
    const p = this._ptr.get(e.pointerId); if (!p || !this.enabled) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (Math.abs(dx) + Math.abs(dy) > 0) e.preventDefault();
    if (this._ptr.size === 1) {
      if (e.pointerType === 'mouse' && (p.b === 2 || p.b === 1 || p.mod)) {          // 旋轉＋俯仰
        this.theta -= dx * .0055; this.phi = clamp(this.phi - dy * .0045, 0, this.maxPhi); this.moved = true; this._rdrag = performance.now();
      } else {                                                                         // 平移：抓住地面
        const before = this.target.clone(); this._pin(this._g, p.x, p.y);
        const now = performance.now(); this._last.push({ t: now, x: this.target.x - before.x, z: this.target.z - before.z });
        while (this._last.length && now - this._last[0].t > 120) this._last.shift();
        if (Math.abs(dx) + Math.abs(dy) > 1) this.moved = true;
      }
    } else if (this._ptr.size === 2 && this._gesture) {
      const [a, b] = [...this._ptr.values()], g = this._gesture, d = Math.hypot(b.x - a.x, b.y - a.y), ang = Math.atan2(b.y - a.y, b.x - a.x), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (!g.mode) {                                                                   // 先判斷這次是「俯仰」還是「縮放／旋轉」
        const ma = [a.x - g.ax, a.y - g.ay], mb = [b.x - g.bx, b.y - g.by], la = Math.hypot(...ma), lb = Math.hypot(...mb);
        if (Math.max(la, lb) < 9) return;
        const parallel = la > 4 && lb > 4 && (ma[0] * mb[0] + ma[1] * mb[1]) / (la * lb) > .85, vertical = Math.abs(ma[1]) > 1.6 * Math.abs(ma[0]) && Math.abs(mb[1]) > 1.6 * Math.abs(mb[0]);
        g.mode = parallel && vertical && Math.abs(d - g.d0) < 14 ? 'tilt' : 'zoom'; g.d = d; g.ang = ang; g.cy = cy;
        this._g = this.ground(cx, cy);
      }
      if (g.mode === 'tilt') this.phi = clamp(this.phi - (cy - g.cy) * .006, 0, this.maxPhi);
      else {
        this.dist = clamp(this.dist * g.d / Math.max(d, 1), this.minDist, this.maxDist);
        let da = ang - g.ang; if (da > Math.PI) da -= TAU; else if (da < -Math.PI) da += TAU; this.theta -= da;
        this._pin(this._g, cx, cy);
      }
      g.d = d; g.ang = ang; g.cy = cy; this.moved = true;
    }
  }
  _up(e) {
    if (!this._ptr.has(e.pointerId)) return;
    const p = this._ptr.get(e.pointerId); if (p.b === 2 && this.moved) this._rdrag = performance.now(); this._ptr.delete(e.pointerId);
    if (this._ptr.size === 1) { const r = [...this._ptr.values()][0]; this._g = this.ground(r.x, r.y); this._gesture = null; this._last.length = 0; return; }
    if (this._ptr.size === 0) {
      this._gesture = null;
      if (this._last.length > 1) {                                                     // 放開時帶一點慣性
        const dt = (performance.now() - this._last[0].t) / 1000; let x = 0, z = 0; for (const s of this._last) { x += s.x; z += s.z; }
        if (dt > .02 && performance.now() - this._last[this._last.length - 1].t < 60) this.vel.set(x / dt, 0, z / dt);
      }
      if (e.pointerType !== 'mouse' && !this.moved && e.type === 'pointerup') {       // 觸控雙點 → 放大
        const now = performance.now(); if (now - this._tap.t < 320 && Math.hypot(p.x - this._tap.x, p.y - this._tap.y) < 28) { this.zoomBy(.5, p.x, p.y); this._tap.t = 0; } else this._tap = { t: now, x: p.x, y: p.y };
      }
    }
  }
  _wheel(e) {
    if (!this.enabled) return; e.preventDefault(); this.onStart && this.onStart(); this.vel.set(0, 0, 0);
    const unit = e.deltaMode === 1 ? 32 : 1, k = Math.exp(clamp(e.deltaY * unit, -240, 240) * (e.ctrlKey ? .012 : .0016));
    this.zoomGoal = clamp((this.zoomGoal ?? this.dist) * k, this.minDist, this.maxDist); this.zoomAnchor = { x: e.clientX, y: e.clientY };
  }
  _key(e) {
    const step = this.dist * .12, f = new THREE.Vector3(-Math.sin(this.theta), 0, -Math.cos(this.theta)), r = new THREE.Vector3(-f.z, 0, f.x);
    const k = { ArrowUp: f, ArrowDown: f.clone().negate(), ArrowRight: r, ArrowLeft: r.clone().negate() }[e.key];
    if (k) { this._begin(); this.vel.copy(k.multiplyScalar(step * 5)); e.preventDefault(); }
    else if (e.key === 'q' || e.key === 'Q') { this._begin(); this.theta += .26; } else if (e.key === 'e' || e.key === 'E') { this._begin(); this.theta -= .26; }
    else if (e.key === '+' || e.key === '=') this.zoomBy(.6); else if (e.key === '-' || e.key === '_') this.zoomBy(1 / .6);
  }
  /** 以螢幕點為中心縮放（沒給座標就用畫面中心）；k < 1 = 放大 */
  zoomBy(k, cx, cy) {
    this.onStart && this.onStart(); const r = this.dom.getBoundingClientRect();
    this.zoomGoal = clamp((this.zoomGoal ?? this.dist) * k, this.minDist, this.maxDist); this.zoomAnchor = { x: cx ?? r.left + r.width / 2, y: cy ?? r.top + r.height / 2 };
  }
  get busy() { return this._ptr.size > 0; }

  /* ---------- 每幀更新 ---------- */
  update(dt) {
    dt = Math.min(dt, .05); if (this.spin) this.theta += this.spin * dt;
    if (this.zoomGoal != null) {
      const g = this.ground(this.zoomAnchor.x, this.zoomAnchor.y), k = 1 - Math.exp(-dt * 14);
      this.dist += (this.zoomGoal - this.dist) * k; this._pin(g, this.zoomAnchor.x, this.zoomAnchor.y);
      if (Math.abs(this.zoomGoal - this.dist) < this.dist * .002) { this.dist = this.zoomGoal; this.zoomGoal = null; }
    }
    if (!this.busy && this.vel.lengthSq() > 1e-4) { this.target.addScaledVector(this.vel, dt); this.vel.multiplyScalar(Math.exp(-dt * 5.5)); if (this.vel.length() < this.dist * .004) this.vel.set(0, 0, 0); }
    if (this.bounds) { this.target.x = clamp(this.target.x, this.bounds.x0, this.bounds.x1); this.target.z = clamp(this.target.z, this.bounds.z0, this.bounds.z1); }
    this.dist = clamp(this.dist, this.minDist, this.maxDist); this.phi = clamp(this.phi, 0, this.maxPhi);
    const gy = Math.max(0, this.heightAt(this.target.x, this.target.z)); this.target.y += (gy - this.target.y) * (1 - Math.exp(-dt * 6));
    this.apply();
    // 不要鑽到地形底下
    const c = this.camera.position, floor = Math.max(0, this.heightAt(c.x, c.z)) + Math.max(.8, this.dist * .02);
    if (c.y < floor) { c.y = floor; this.camera.lookAt(this.target); this.camera.updateMatrixWorld(); }
  }
  /** 目前狀態／設定狀態（給飛行動畫用） */
  get() { return { x: this.target.x, y: this.target.y, z: this.target.z, dist: this.dist, theta: this.theta, phi: this.phi }; }
  set(s) { if (s.x != null) this.target.x = s.x; if (s.y != null) this.target.y = s.y; if (s.z != null) this.target.z = s.z; if (s.dist != null) this.dist = s.dist; if (s.theta != null) this.theta = s.theta; if (s.phi != null) this.phi = s.phi; }
}
