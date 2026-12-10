/* =====================================================================
 * 旅程：一趟旅行 = { id, title, start:'YYYY-MM-DD', days:[DAY] }
 *   - 內建旅程（BUILTIN）：行程在 data.js 的 ITINERARY。
 *   - 烘進網站的旅程（album.js 的 ALBUM.trips，由 tools/add_memories.py 產生）。
 *   - 使用者在這台裝置新增的旅程：存在 localStorage。
 * 目前所有旅程共用同一張 3D 地圖（小琉球＋東港）；別的目的地要先烘那裡的地理資料。
 * 這個檔案只管資料與儲存，不碰畫面。
 * ===================================================================== */
import { CONFIG, ITINERARY } from './data.js';
import { ALBUM } from './album.js';

const WD = '日一二三四五六', LS_TRIPS = 'xlq3d-trips', LS_CUR = 'xlq3d-trip', LS_VIS = 'xlq3d-visited';
const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
const clone = o => JSON.parse(JSON.stringify(o));

export const BUILTIN = { id: 'liuqiu-2027-01', title: '東港・小琉球 6 日', start: '2027-01-29', who: '一個人', builtin: true };
export const parseDate = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };

/** 從出發日產生 n 天的空白行程 */
export function makeDays(start, n) {
  const d0 = parseDate(start);
  return Array.from({ length: n }, (_, i) => { const d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i);
    return { md: `${d.getMonth() + 1}/${d.getDate()}`, wd: '週' + WD[d.getDay()], title: `第 ${i + 1} 天`, stops: [] }; });
}
const userTrips = () => get(LS_TRIPS, []).filter(t => t && t.id && t.id !== BUILTIN.id && Array.isArray(t.days));
/** 全部旅程：內建 → 烘進網站的 → 這台裝置新增的（同 id 時以裝置上的為準） */
export function listTrips() {
  const user = userTrips(), ids = new Set(user.map(t => t.id));
  return [BUILTIN, ...(ALBUM.trips || []).filter(t => t.id !== BUILTIN.id && !ids.has(t.id)).map(t => ({ ...t, baked: true })), ...user];
}
/** 讀某趟旅程的行程（valid 用來檢查景點 id 都還存在；壞掉就退回原始行程） */
export function loadDays(trip, valid) {
  if (trip.builtin) { const d = get(CONFIG.STORAGE_KEY, null); return d && d.length === ITINERARY.length && valid(d) ? d : clone(ITINERARY); }
  if (trip.baked) { const d = get('xlq3d-days-' + trip.id, null); if (d && valid(d)) return d; }
  const base = clone(trip.days || []).map(d => ({ ...d, stops: (d.stops || []).filter(st => valid([{ stops: [st] }])) }));
  return base.length ? base : makeDays(trip.start, 1);
}
export function saveDays(trip, days) {
  if (trip.builtin) return set(CONFIG.STORAGE_KEY, days);
  if (trip.baked) return set('xlq3d-days-' + trip.id, days);
  const all = get(LS_TRIPS, []), t = all.find(x => x && x.id === trip.id); if (!t) return false; t.days = days; trip.days = days; return set(LS_TRIPS, all);
}
/** 日期範圍字串：short「1/29（五）– 2/3（三）」、long「2027.1.29（五）– 2.3（三）」 */
export function tripDates(trip, days) {
  const a = days[0], b = days[days.length - 1], y = parseDate(trip.start).getFullYear(), f = (d, sep) => `${d.md.replace('/', sep)}（${d.wd.slice(1)}）`;
  if (!a) return { short: '', long: String(y) };
  return { short: a === b ? f(a, '/') : `${f(a, '/')}– ${f(b, '/')}`, long: `${y}.` + (a === b ? f(a, '.') : `${f(a, '.')}– ${f(b, '.')}`) };
}
export function createTrip({ title, start, n }) {
  const t = { id: `trip-${start}-${Math.random().toString(36).slice(2, 6)}`, title: String(title).trim() || '新的旅程', start, days: makeDays(start, Math.max(1, Math.min(30, n | 0))) };
  const all = get(LS_TRIPS, []); all.push(t); return set(LS_TRIPS, all) ? t : null;
}
/** 新增或覆蓋一趟旅程（匯入備份時用） */
export function upsertTrip(t) { const all = get(LS_TRIPS, []).filter(x => x && x.id !== t.id); all.push({ id: t.id, title: t.title, start: t.start, days: t.days }); return set(LS_TRIPS, all); }
export function renameTrip(id, title) { const all = get(LS_TRIPS, []), t = all.find(x => x && x.id === id); if (!t) return false; t.title = title; return set(LS_TRIPS, all); }
export function deleteTrip(id) { const v = get(LS_VIS, {}); delete v[id]; set(LS_VIS, v); return set(LS_TRIPS, get(LS_TRIPS, []).filter(x => x && x.id !== id)); }
export const currentTripId = () => get(LS_CUR, BUILTIN.id);
export const setCurrentTrip = id => set(LS_CUR, id);

/** 打卡：{ spotId: 時間戳 }。裝置上的紀錄蓋過烘進網站的；0 = 取消 */
export function visitedOf(tripId) { const out = { ...((ALBUM.visited || {})[tripId] || {}), ...(get(LS_VIS, {})[tripId] || {}) }; for (const k in out) if (!out[k]) delete out[k]; return out; }
export function setVisited(tripId, spot, t) { const v = get(LS_VIS, {}); (v[tripId] ||= {})[spot] = t || 0; return set(LS_VIS, v); }
