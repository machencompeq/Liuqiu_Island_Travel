# CLAUDE.md：小琉球 3D 互動旅遊手冊

給 Claude Code 的專案說明。開工前請先讀完這份，再看 `docs/roadmap.md` 決定要做什麼。

## 1. 這是什麼

一位旅客（一個人、會拍底片相機）在 **2027/1/29（五）– 2/3（三）** 去東港＋小琉球的 6 天行程，做成單頁 3D 互動手冊：

- 3D 島嶼（插畫地形／Esri 衛星＋真實高程／Google 2D 圖磚／Google Photorealistic 3D Tiles）
- 左側日期 rail：「地圖」= 6 天總覽（每天一個顏色）、1/29…2/3 = 單日行程
- 行程可拖曳排序、最短路徑／順逆時針環島最佳化，3D 路線即時重算
- 景點詳情視窗（照片輪播、停留時間、潮汐／注意事項、交通貼士、設為下一站）
- 地標用程序化幾何「雕刻」（花瓶岩、白燈塔、廟宇燕尾屋頂、牌樓、涼亭、洞穴、榕樹、港口船隻、海上教堂…），另有游動海龜與來回的交通船

**使用者**：台灣人，介面全部用**繁體中文（台灣用語）**。主要用 iPad／手機，打算放到 **GitHub Pages**。偏好有架構、分層清楚的說明文件。

## 2. 怎麼跑

```bash
python3 -m http.server 8080        # 或 npm run dev；ES modules 不能用 file:// 開
# 打開 http://localhost:8080
```

- 依賴全部走 CDN（jsDelivr）：three@0.170.0、gsap@3.12.5、3d-tiles-renderer@0.5.4（只有切到 Google 3D 才動態載入）。
- `npm install` 只是為了離線測試（smoke test 會把 CDN 請求導到 node_modules）。
- 單檔版：`python3 tools/build_single.py` → `dist/xiaoliuqiu-3d-guide.html`（圖片轉 data URI）。

## 3. 檔案結構

```
index.html            頁面骨架（rail、topbar、圖層面板、行程面板、HUD、modal、燈箱）
src/styles.css        全部樣式（手機斷點 760px：面板變底部抽屜、rail 變窄）
src/data.js           ★ 資料層：CONFIG、COASTLINE、DAY_COLORS、SPOTS、ITINERARY、ROADS
src/app.js            主程式（約 730 行，章節編號如下）
assets/binwan.jpg     濱灣文旅照片（旅客本人拍的）
dist/                 build_single.py 的輸出
docs/                 行程、研究筆記（座標來源）、Google 金鑰設定、roadmap、原始需求
tools/                build_single.py、make_fake_tiles.py、smoke_test.py
```

### app.js 章節地圖

| # | 內容 | 重點 |
|---|---|---|
| 2 | 工具 | `toLocal/toLatLon`（1 單位 = 10 m，原點 `CONFIG.ORIGIN`，北 = −z）、`toMainland`（東港縮圖座標）、fbm 雜訊、Commons URL、底片風格 placeholder |
| 3 | 狀態 | `state = { days, active(-1=總覽), cursor, mode('art'|'sat'|'g3d'), layer, vex, sculpt }`，行程存 localStorage（key `xlq3d-itinerary-v3`） |
| 4 | 場景 | renderer、OrbitControls（限制俯仰角）、天空球、4-1 海岸線＋SDF 距離場（261² grid，同時做成水面用的 DataTexture）、4-2 `heightAt()`（插畫程序化／DEM×誇張倍率／GLB raycast）、4-3 插畫地形、4-4 海洋 ShaderMaterial（淺灘、浪花、菲涅耳、衛星區域半透明）、4-5 東港縮圖平台 |
| 5 | 道路網與路徑 | 環島公路 = 海岸線內縮 12 單位；`ROADS` 以景點為轉折點的示意內陸道路；Dijkstra；`segment()` 自動判斷島內／本島直線／交通船弧線 |
| 6 | 路線 | TubeGeometry＋流動條紋 shader（uv.x = 沿線距離），每天一色＋加色發光外管 |
| 7 | 雕刻地標 | `BUILD[model]()` 程序化模型、`twRoof()` 燕尾屋頂、`tree()`、`boat()`、海龜、交通船動畫 |
| 8 | 標記 | 光柱＋浮動頭＋CSS2D 標籤；總覽顯示日期徽章、單日顯示站序 |
| 9 | 攝影機 | `flyTo()`（GSAP）、`flyToPoints()` 會避開側欄／底部抽屜 |
| 10 | UI | rail、面板（總覽卡片／單日清單＋pointer 拖曳排序）、候選景點 chips、`setNext()`、`optimize()`（最近鄰＋2-opt、依方位角排序） |
| 11 | 詳情視窗 | 照片 scroll-snap 輪播、燈箱、載入失敗自動換 placeholder |
| 12 | 點擊／懸停 | raycast 隱形 hit 球 |
| 13 | 圖層 | 13-1 AWS Terrarium 高程＋放射掃描抽真實海岸線；13-2 Esri／Google 2D（createSession）；13-3 Google 3D Tiles（GoogleCloudAuthPlugin、Draco、ReorientationPlugin、海平面自動校正）；13-4 `setMode()`／`applyLayer()`／圖層面板 |
| 14 | 模式 A | `CONFIG.MODEL_URL` 指向 Blender GLB 時改用外部模型 |
| 15 | 啟動／動畫迴圈 | 啟動先插畫，背景套用上次圖層（預設 Esri）；`window.__xlq` 是除錯掛勾（測試會用） |

### 資料模型（src/data.js）

```js
SPOT = { id, name, lat, lon, approx?, model, water?, mainland?, candidate?, tags[],
         intro, stay, best, tide, transport, photos:[{ commons:'檔名' | url, caption, credit? }] }
DAY  = { md:'1/30', wd:'週六', title, stops:[{ s:spotId, t:'時間字串', n:'備註' }] }
```
- `approx:true` = 座標是估計值，UI 會標「估計」。來源見 `docs/research-notes.md`。
- `mainland:true` 的景點畫在東港縮圖平台（`MAINLAND_SCALE` 0.3，非等比）。
- `water:true` 的模型放在原始座標（可在海上），標記則被推回陸地。

## 4. 不能違反的約束

1. **Google 只能用官方 Map Tiles API**（使用者自己的金鑰，存在 localStorage）。不要改用 `mt1.google.com` 之類非官方圖磚網址，違反 Google 條款。必須顯示 Google 與資料來源 attribution（右下 `#attr`）。
2. **照片只用有授權的來源**（目前是 Wikimedia Commons，保留作者／授權連結）。不要抓部落格或新聞的照片。
3. **claude.ai 的 artifact 頁面有 CSP**：外部圖片、fetch 全部被擋，所以那裡只會是插畫模式、照片顯示 placeholder。所有外部載入都要有失敗退回（目前已做到），不要讓頁面因此壞掉。
4. 介面文字用繁體中文（台灣）。不要用簡體或中國用語。
5. 座標若要改，請附來源（優先順序：大鵬灣國家風景區官網 dbnsa.gov.tw → Wikipedia／Wikidata／Commons → 其他）。
6. 行程內容是使用者自己的決定（時間、順序、店家），不要擅自改；有問題請在 UI 或文件提醒。

## 5. 測試

```bash
npm install                                  # three / gsap / 3d-tiles-renderer 本機副本
pip install -r tools/requirements.txt && playwright install chromium
python3 tools/make_fake_tiles.py             # 產生假衛星／高程圖磚
python3 tools/smoke_test.py                  # 有 JS 錯誤會 exit 1；截圖在 tools/screenshots/
```
smoke test 會攔截 CDN、Esri、AWS 請求導到本機，Wikimedia 和 Google 一律擋掉。**Google 2D／3D 圖層從未在真實金鑰下測過**，修改那段時要特別小心，最好請使用者用真金鑰驗證。

## 6. 已知問題（詳見 docs/roadmap.md）

- 路線走的是「示意道路網」（海岸內縮＋幾條直線），不是真實道路。
- 拖曳排序後時間欄位不會重算。
- 衛星模式的影像範圍邊界在遠景看得到方框。
- 總覽在手機上標籤擁擠，沒有碰撞避讓。
- Google 3D 的海平面用 `GEOID_M=19` 估計再自動校正，校正邏輯沒驗證過。
- 極之宿一館、落日亭、碧雲寺、海洋館等座標是估計值（見 research-notes）。
- app.js 是單一大模組，之後可拆成 scene / layers / routing / ui / models。
