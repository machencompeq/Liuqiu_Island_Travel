# CLAUDE.md：小琉球 3D 互動旅遊手冊

給 Claude Code 的專案說明。開工前請先讀完這份，再看 `docs/roadmap.md` 決定要做什麼。

## 1. 這是什麼

一位旅客（一個人、會拍底片相機）在 **2027/1/29（五）– 2/3（三）** 去東港＋小琉球的 6 天行程，做成單頁 3D 互動手冊：

- **一張 3D 實景地圖**（不再分模式）：真實比例的小琉球＋東港＋台灣本島遠景，衛星影像貼在真實高程上，海面、建築、樹木、地標都是立體的
- 左側日期 rail：「地圖」= 6 天總覽（每天一個顏色）、1/29…2/3 = 單日行程
- 行程可拖曳排序、最短路徑／順逆時針環島最佳化，路線沿**真實道路**即時重算
- 景點詳情視窗（本機靜態照片輪播＋燈箱、停留時間、潮汐／注意事項、交通貼士、設為下一站）
- 地標用程序化幾何「雕刻」（花瓶岩、白燈塔＋旋轉光束、廟宇燕尾屋頂、牌樓、涼亭、洞穴、榕樹、港口船隻…），另有游動海龜與沿真實航線來回的交通船
- 電影導覽：上下黑邊、字幕、逐站自動運鏡

**使用者**：台灣人，介面全部用**繁體中文（台灣用語）**。主要用 iPad／手機，打算放到 **GitHub Pages**。偏好有架構、分層清楚的說明文件。

## 2. 怎麼跑

```bash
python tools/serve.py              # 或 npm run dev → http://localhost:8080
```

- **不要用 `python -m http.server`**：Windows 上它把 `.js` 回成 `text/plain`，ES module 會被瀏覽器拒絕（畫面空白）。`tools/serve.py` 固定回正確 MIME。
- 依賴全部走 CDN（jsDelivr）：three@0.170.0、gsap@3.12.5、3d-tiles-renderer@0.5.4（只有開 Google 3D 才動態載入）。
- 網址加 `?nopost` 可關掉後製（除錯用）。
- 單檔版：`python tools/build_single.py` → `dist/xiaoliuqiu-3d-guide.html`（模組以 blob 載入、geo 柵格內嵌、照片連 Commons 原圖）。

## 3. 檔案結構

```
index.html            頁面骨架（rail、topbar、設定面板、行程面板、HUD、modal、燈箱、電影模式黑邊）
src/styles.css        全部樣式（響應式斷點見下方「響應式版面」）
src/data.js           ★ 資料層：CONFIG、DAY_COLORS、SPOTS、ITINERARY、TURTLE_SPOTS／TURTLE_INFO（海龜出沒點）、SNORKEL（浮潛業者）
src/geo.js            ★ 自動產生（tools/bake_geo.py）：OSM 海岸線／道路／建築／綠地／航線，單位公尺
src/photos.js         ★ 自動產生（tools/fetch_photos.py）：每個景點的照片清單與授權
src/camera.js         地圖式攝影機 MapCamera（抓地平移、游標為中心縮放、右鍵／Alt＋拖曳／雙指旋轉與俯仰、Q／E 鍵、`spin` 持續旋轉、慣性）
src/models.js         程序化地標模型 BUILD[model]()、tree、palm、ferryBoat（雙層交通船）、scooter（機車＋騎士）、makeTurtle
src/app.js            主程式（約 800 行，章節編號如下）
assets/geo/*.png      自動產生：island（海岸距離場＋高程）、donggang（陸地遮罩）、region（遠景高程）
assets/photos/<id>/   自動產生：景點照片（Wikimedia Commons，長邊 ≤1280px）
assets/binwan.jpg     濱灣文旅照片（旅客本人拍的）
dist/                 build_single.py 的輸出
docs/                 行程、研究筆記（座標來源）、照片出處、Google 金鑰設定、roadmap、原始需求
tools/                serve.py、bake_geo.py、fetch_photos.py、build_single.py、smoke_test.py
tools/cache/          bake_geo.py 的下載快取（已 gitignore）
```

### app.js 章節地圖

| # | 內容 | 重點 |
|---|---|---|
| 2 | 工具 | `toLocal/toLatLon`（**1 單位 = 10 m，真實比例**，原點 `CONFIG.ORIGIN`，x 東、z 南）、hash 雜訊、底片風格 placeholder |
| 3 | 狀態 | `state = { days, active(-1=總覽), cursor, hovered, base('vector'|'esri'|'google'), g3d, cine }`，行程存 localStorage |
| 4 | 場景 | renderer、光、天空穹頂 shader（漸層＋太陽＋雲）、霧 |
| 4-1 | 地理柵格 | 讀 `assets/geo/*.png` → `sdfAt`（離岸距離）、`hIslAt`、`maskAt`、`regAt`；同時做成海面 shader 用的貼圖 |
| 4-2 | 高度 | `heightAt()`＝島（海岸線＋DEM×`V_EXAG`）／東港（遮罩）／遠景（粗高程） |
| 4-3 | 地形圖塊 | `P.island`／`P.donggang`／`P.region` 各一張 canvas 貼圖：先畫內建向量地圖（沒網路時的樣子），衛星影像到了再換 |
| 4-4 | 海洋 | ShaderMaterial：雜訊長浪＋短波、菲涅耳天空反射、太陽碎光、岸邊浪花（SDF）、淺水透出影像中的珊瑚礁 |
| 4-5 | 建築、樹木 | OSM 輪廓擠出（屋頂貼衛星影像、牆面程序化窗戶）；樹依影像綠色程度撒 InstancedMesh，會避開道路／建築／景點 |
| 4-6 | 衛星影像 | Esri 圖磚（或 Google 官方 2D tiles session）直接畫進各圖塊的 canvas，先低解析再高解析 |
| 5 | 道路網與路徑 | `GEO.roads` 接成圖、每 15 m 加密、Dijkstra＋binary heap；`segment()` 自動判斷島內／東港／交通船航線 |
| 6 | 路線 | 貼地緞帶（螢幕固定寬度、深色描邊、指向前進方向的流動箭頭、渡輪虛線；總覽時每天錯開車道）。`buildRider()`／`updateRider()`：單日時一台機車沿當天路線跑，過海那段換成交通船；速度跟鏡頭遠近走（拉近 ≈ 真實車速） |
| 7 | 模型 | `rebuildModels()`；`scaled[]`（遠看放大成圖示、近看接近真實比例）、`animated[]`（燈塔光束、海龜、交通船）。海龜：`TURTLE_SPOTS` 每個點一群（很高 5 隻、高 4、其他 2；`makeTurtle()` 做一隻再 clone），外加 `.tk` 機率標籤（擠的時候縮成小圖示） |
| 8 | 標記 | CSS 圖釘＋螢幕空間碰撞避讓（`.mini`／`.gone`） |
| 9 | 攝影機 | `cam`（MapCamera）、`flyTo()`、`flyToPoints()`（依鏡頭方向量範圍，避開側欄／底部抽屜，避讓量直接量 DOM）。右下角 `#rotL`／`#rotR`（點一下 45°、按住持續轉）、`#compass`（拖曳旋轉、點一下回正北） |
| 10 | UI | rail、面板（總覽卡片／單日清單＋拖曳排序）、候選景點、`setNext()`、`optimize()` |
| 11 | 詳情視窗 | `photoList()`（`PHOTOS`）、本機檔失敗 → `remote` → placeholder；輪播、縮圖列、燈箱；別名／範圍內小景點／海龜遇見機率。`openTurtleGuide(focusId)`：「海龜與浮潛」指南（出沒點與機率、一月注意事項、浮潛業者、報名時間、規定、來源），由上方 `#btnTurtle`、海龜標籤、景點卡片開啟 |
| 12 | 點擊／懸停 | 用螢幕距離挑最近的景點 |
| 13 | 設定 | Google 金鑰（選用）、Google 3D 實景（實驗性）、`updateAttr()` 出處標示 |
| 14 | 電影模式 | `startCine()`／`stopCine()` |
| 14b | 街景 | 把 `#peg` 小人拖到地圖上（或點小人再點地圖）→ `dropPeg()`：預設 `openGoogleStreet(x,z)` 直接開 **Google 街景**（沒金鑰 = 官方 Maps URL 開新分頁並留一張 `#gsv` 卡片；有金鑰且勾選嵌入 = Maps Embed API 的 iframe，`#gsv.embed`）；設定裡勾「改用 3D 模擬街景」（localStorage `xlq3d-street-sim`）才走 `enterStreet(x,z)`：吸附到最近的道路節點，第一人稱（`street = { on, x, y, z, yaw, pitch }`，視角 62°）；拖曳環顧、點路面或 `streetForward()` 沿道路圖前進；`buildRoadMesh()` 第一次進街景時把所有道路鋪成柏油路面；`#stG` 連到**官方 Google Maps URL** 的街景（不需金鑰、開新分頁）；`exitStreet()` |
| 15 | 後製 | EffectComposer：清除壞像素 → Bloom → Output → 調色／暗角／顆粒；手機不開 |
| 16 | 啟動／迴圈 | 陰影只在鏡頭移動夠遠時重算（`shadowDirty`）；效能保護：每 2.5 秒量實際 fps，連續兩次 < 27 就降一級（關後製 → 樹減半 → 降解析度）。`window.__xlq` 是除錯掛勾（測試會用）：`state, SPOTS, cam, P, animated, renderer, scene, perf, post, toLocal, openModal, setDay, flyTo, startCine, stopCine, street, enterStreet, exitStreet, streetForward, rider, riderObj, ready` |

### 響應式版面（`src/styles.css` 與 `app.js` 的 `compact()`／`shortScreen()` 用同一組條件，要改請一起改）

| 版面 | 條件 | 樣子 |
|---|---|---|
| 桌面／平板橫放 | 其他 | 左 rail＋側邊面板（`--panel` 350px；≤1180px 寬縮成 308px 並藏圖例；≥1700px 放大成 390px） |
| 手機、平板直放（compact） | `(max-width:900px) and (orientation:portrait)` 或 `(max-width:760px) and (min-height:541px)` | 面板變底部抽屜（高度 `--sheet`），預設收起；平板直放字級與 rail 較大 |
| 手機橫放（short） | `(max-height:540px) and (orientation:landscape)` | 側邊面板預設收起、控制鈕橫排、景點視窗左圖右文、電影黑邊變薄 |

HUD（右下）由下往上排：旋轉 → 縮放 → 街景小人 → 看整段 → 圖例，高度不夠會自動往左折成第二欄。位置都有算 `safe-area-inset`，高度用 `dvh`（有支援時）。

### 資料模型

```js
// src/data.js
SPOT = { id, name, alias?[], incl?[], partOf?:spotId, lat, lon, src:'dbnsa'|'wikidata'|'osm'|'est', approx?, model, water?, mainland?, candidate?, tags[],
         intro, stay, best, tide, transport }
DAY  = { md:'1/30', wd:'週六', title, stops:[{ s:spotId, t:'時間字串', n:'備註' }] }
// 海龜與浮潛（2026-12-10 整理；每一條都要有來源，查不到就寫查不到，不能編數字）
TURTLE_SPOTS = [{ id, name, lat, lon, spot:spotId, level?:'很高'|'高'|'中'|'低', how, note, src:[TURTLE_INFO.sources 的索引] }]   // 沒有 level = 資料不足
TURTLE_INFO  = { intro, levelNote, facts[], season[], rules[], sources:[{ t, u }] }      // facts／season／rules 的項目是 { t, src[] }
SNORKEL      = { checked:'查詢日期', note, shops:[{ name, rating, area, price, time, incl, book, url?, note }], booking:[{ t }], sources[] }
// src/photos.js（自動產生）
PHOTOS = { spotId: [{ src:'assets/photos/…', remote:'https://upload.wikimedia.org/…', caption, author, license, page, w, h }] }
// src/geo.js（自動產生，座標是相對 ORIGIN 的公尺：x 東、z 南）
GEO = { island:{half,raster}, donggang:{bbox,raster}, region:{bbox,raster}, coast, roads[4 級], dgRoads, buildings, green, sand, water, dgWater, dgGreen, ferry }
```
- `alias` = 同一個地方的其他叫法；`incl` = 範圍內還包含的小景點；`partOf` = 其實在另一個景點的範圍內（例：紅番石・觀音石 ⊂ 厚石裙礁）。景點卡片與候選清單會顯示，免得使用者以為有沒去到的點。只寫查證過的（見 research-notes）。
- `src:'est'`／`approx:true` = 座標是估計值，UI 會標「估計」。來源見 `docs/research-notes.md`。
- `mainland:true` 的景點在東港（真實位置，不再是縮圖平台）。
- `water:true` 的模型放在原始座標（可在海上），標記則被推回陸地。

### 重新產生資料

```bash
python tools/bake_geo.py        # OSM（api.openstreetmap.org，Overpass 在這個網路連不到）＋AWS Terrarium → src/geo.js、assets/geo/*.png
python tools/fetch_photos.py    # 依程式內的 CURATED 清單從 Commons 下載 → assets/photos/、src/photos.js、docs/photo-credits.md
```

## 4. 不能違反的約束

1. **Google 只能用官方 Map Tiles API**（使用者自己的金鑰，存在 localStorage）。不要改用 `mt1.google.com` 之類非官方圖磚網址，違反 Google 條款。必須顯示 Google 與資料來源 attribution（右下 `#attr`）。
2. **照片只用有授權的來源**（Wikimedia Commons，保留作者／授權連結，見 `docs/photo-credits.md`）。不要抓部落格或新聞的照片。
3. **所有外部載入都要有失敗退回**：衛星影像載不到 → 內建向量地圖；本機照片 → Commons 原圖 → placeholder；後製載不到 → 直接算圖。不要讓頁面因此壞掉。
4. 介面文字用繁體中文（台灣）。不要用簡體或中國用語。
5. 座標若要改，請附來源（優先順序：大鵬灣國家風景區官網 dbnsa.gov.tw → Wikipedia／Wikidata／Commons → OpenStreetMap → 其他），並更新 `src` 欄位與 research-notes。
6. 行程內容是使用者自己的決定（時間、順序、店家），不要擅自改；有問題請在 UI 或文件提醒。浮潛業者同理：只列有來源的資料與查詢日期，不替使用者挑店。
8. 海龜機率、業者評分、報名規則這類資訊**一定要有來源**（`TURTLE_INFO.sources`／`SNORKEL.sources`），沒有公開數據就寫「資料不足／查不到」，不要自己估百分比。
7. OSM 資料是 ODbL：畫面要標「© OpenStreetMap contributors」。

## 5. 測試

```bash
pip install -r tools/requirements.txt && playwright install chromium
python tools/smoke_test.py            # 擋掉外部影像 → 測內建向量地圖；四種螢幕：桌面 1400×860、手機直放 390×844、手機橫放 844×390、平板直放 820×1180
python tools/smoke_test.py --live     # 真實網路（Esri 衛星影像）
python tools/smoke_test.py --dist     # 測單檔版
```
有 JS 錯誤或檢查不過會 exit 1；截圖在 `tools/screenshots/`。`npm install` 是選用的（讓 CDN 請求改讀 node_modules，完全離線也能測）。

**Google 2D／3D 圖層從未在真實金鑰下測過**，修改那段時要特別小心，最好請使用者用真金鑰驗證。

shader 的坑：負數丟進 `pow()`、顏色出現負值，都會變成 NaN → 後製的 Bloom 會把它擴散成整片黑。寫 shader 時底數一律 `max(…, 0.0)`。

## 6. 已知問題（詳見 docs/roadmap.md）

- 海龜「遇見機率」只是定性等級（查不到各地點的公開機率數據）；浮潛業者評分是 2026-12-10 的快照，出發前應再查一次（合法業者名單上有兩家的保險期限在出發前到期或已過期）。
- 這趟（1/29–2/3）在潮間帶封閉休養期（12/1–3/31）內：杉福、肚仔坪等候選景點的卡片已加警語，行程本身沒動。

- 街景是「站在這個 3D 世界裡看」，不是真實照片：地面是衛星影像（近看會糊）、建築是白模。要看真實街景請按街景列的「Google 街景 ↗」（官方連結，開新分頁；小琉球部分小路 Google 沒有街景）。
- 街景的路面寬度是依 OSM 道路等級猜的（8／6／4.2／2.2 m），路口沒有做接合。

- 拖曳排序後時間欄位不會重算。
- 內顯等級的電腦（實測 Intel UHD 730、1440×880）開後製只有約 20 fps，會自動關掉後製回到 30–40 fps；真的 iPad／手機上的效能還沒實測。
- 近看時衛星影像會糊（Esri z17 約 1.2 m／像素）；建築高度多數是猜的（OSM 沒有樓層資料）。
- 遠景圖塊與東港圖塊交界處解析度差異看得出來。
- Google 2D／3D 未經真金鑰驗證；3D 的海平面校正邏輯沒驗證過。
- 極之宿一館、鹿粼、海洋館、浮潛集合點、海景咖啡、濱灣文旅、光復路是估計座標（見 research-notes）。
- `tools/make_fake_tiles.py` 已經用不到（舊版測試用的假圖磚）。
- app.js 仍是一個大模組，之後可再拆 scene／terrain／routing／ui。
