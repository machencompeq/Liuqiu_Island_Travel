/* =====================================================================
 * 瀏覽器端的照片倉庫：自己拍的照片存在這台裝置的 IndexedDB（不會上傳）。
 *   - 紀錄：{ id, trip, spot, t, cap, w, h, blob（長邊 ≤1600 的 JPEG）, thumb（≤480） }
 *   - 存之前會重新壓縮 → 原檔的 EXIF（含 GPS 定位）不會留下來。
 *   - IndexedDB 不能用（無痕模式、空間不足）時退回記憶體：這次開著看得到，重新整理就沒了。
 *   - zipStore／unzip：備份檔（不壓縮的 zip，JPEG 本來就壓不小）。
 * 這個檔案不碰畫面，也不碰 three.js。
 * ===================================================================== */
const DB = 'xlq3d-album', STORE = 'photos';
let dbp = null, persistent = true; const mem = new Map();
function open() {
  return dbp || (dbp = new Promise((res, rej) => { const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => { rq.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('trip', 'trip'); };
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); rq.onblocked = () => rej(new Error('blocked'));
  }).catch(() => { persistent = false; return null; }));
}
const tx = async (mode, fn) => { const db = await open(); if (!db) return undefined;
  return new Promise((res, rej) => { const t = db.transaction(STORE, mode), r = fn(t.objectStore(STORE)); t.oncomplete = () => res(r ? r.result : null); t.onerror = t.onabort = () => rej(t.error || new Error('tx')); }); };
/** 這台裝置能不能把照片留下來（false = 只在記憶體） */
export const dbOk = () => persistent;
export async function dbAll(trip) { let rows = []; try { rows = (await tx('readonly', s => s.index('trip').getAll(trip))) || []; } catch (e) { persistent = false; } return [...rows, ...[...mem.values()].filter(p => p.trip === trip)]; }
/** 存一張；回傳 true = 真的寫進 IndexedDB */
export async function dbPut(rec) { try { if ((await tx('readwrite', s => s.put(rec))) !== undefined) { mem.delete(rec.id); return true; } } catch (e) {} mem.set(rec.id, rec); return false; }
export async function dbGet(id) { if (mem.has(id)) return mem.get(id); try { return (await tx('readonly', s => s.get(id))) || null; } catch (e) { return null; } }
export async function dbUpdate(id, patch) { const r = await dbGet(id); if (!r) return false; Object.assign(r, patch); await dbPut(r); return true; }
export async function dbDel(id) { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch (e) {} }
/** 請瀏覽器不要自動清掉這個網站的資料（不保證成功，Safari 尤其如此） */
export async function askPersist() { try { return !!(navigator.storage && navigator.storage.persist && await navigator.storage.persist()); } catch (e) { return false; } }

/** 從 JPEG 讀拍攝時間與 GPS（只看檔頭的 EXIF；讀不到就回空物件） */
export function readExif(buf) {
  const out = {};
  try { const v = new DataView(buf); if (v.getUint16(0) !== 0xFFD8) return out; let o = 2;
    while (o + 4 < v.byteLength) { const m = v.getUint16(o), len = v.getUint16(o + 2); if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) break;
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) { const t = o + 10, le = v.getUint16(t) === 0x4949, u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
        const ifd = (p, fn) => { const n = u16(p); for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; fn(u16(e), u32(e + 4), e + 8); } };
        const str = (e, cnt) => { const p = cnt > 4 ? t + u32(e) : e; let s = ''; for (let i = 0; i < cnt - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
        const rat3 = e => { const p = t + u32(e); return [0, 1, 2].map(i => u32(p + i * 8) / (u32(p + i * 8 + 4) || 1)); };
        let exif = 0, gps = 0, dt = '';
        ifd(t + u32(t + 4), (tag, cnt, e) => { if (tag === 0x8769) exif = u32(e); else if (tag === 0x8825) gps = u32(e); });          // 只認「拍攝時間」(0x9003)；0x0132 是檔案修改時間，掃描檔會是掃描那天
        if (exif) ifd(t + exif, (tag, cnt, e) => { if (tag === 0x9003) dt = str(e, cnt); });
        if (gps) { const g = {}; ifd(t + gps, (tag, cnt, e) => { if (tag === 1 || tag === 3) g[tag] = String.fromCharCode(v.getUint8(e)); else if (tag === 2 || tag === 4) g[tag] = rat3(e); });
          if (g[2] && g[4]) { const d = a => a[0] + a[1] / 60 + a[2] / 3600, lat = d(g[2]) * (g[1] === 'S' ? -1 : 1), lon = d(g[4]) * (g[3] === 'W' ? -1 : 1); if (isFinite(lat) && isFinite(lon) && (lat || lon)) { out.lat = lat; out.lon = lon; } } }
        const mm = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(dt); if (mm && +mm[1] > 1970) out.t = new Date(+mm[1], mm[2] - 1, +mm[3], +mm[4], +mm[5], +mm[6]).getTime();
        break; }
      o += 2 + len; } } catch (e) {}
  return out;
}
async function bitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) {}
  return new Promise((res, rej) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('讀不了這個檔案')); }; im.src = u; });
}
const shrink = (src, w, h, max, q) => new Promise((res, rej) => { const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); c.toBlob(b => b ? res({ blob: b, w: c.width, h: c.height }) : rej(new Error('壓縮失敗')), 'image/jpeg', q); });
/** 把使用者選的檔案變成要存的樣子：縮圖、讀拍攝時間與 GPS。timed = 時間是不是真的從照片讀到的 */
export async function prepPhoto(file) {
  let ex = {}; try { ex = readExif(await file.slice(0, 262144).arrayBuffer()); } catch (e) {}
  const bm = await bitmap(file), w = bm.width || bm.naturalWidth, h = bm.height || bm.naturalHeight; if (!w || !h) throw new Error('讀不了這個檔案');
  const full = await shrink(bm, w, h, 1600, .86), th = await shrink(bm, w, h, 480, .8); if (bm.close) bm.close();
  return { blob: full.blob, thumb: th.blob, w: full.w, h: full.h, t: ex.t || file.lastModified || Date.now(), timed: !!ex.t, lat: ex.lat, lon: ex.lon };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = ~0; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** 做一個不壓縮的 zip。files = [{ name, data: Uint8Array }] → Blob */
export function zipStore(files) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const f of files) { const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length, h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, nm.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data); cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + n; }
  const cs = cen.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
/** 讀 zip（不壓縮或 deflate）→ [{ name, data: Uint8Array }] */
export async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder(); let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('這不是 zip 檔');
  const n = v.getUint16(e + 10, true), out = []; let p = v.getUint32(e + 16, true);
  for (let i = 0; i < n && v.getUint32(p, true) === 0x02014b50; i++) { const method = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)), ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true); let data = u8.subarray(ds, ds + cs);
    if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); else if (method !== 0) throw new Error('這個 zip 的壓縮方式不支援');
    if (!name.endsWith('/')) out.push({ name, data }); p += 46 + nl + el + cl; }
  return out;
}
