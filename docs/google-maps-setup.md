# Google 圖層設定（Map Tiles API）

**不設定也能用**：手冊預設用 Esri 衛星影像，不需要任何金鑰。

如果想把底圖換成 Google 的衛星影像，或試試「Google 3D 實景」（實驗性），兩者都走 Google 官方 **Map Tiles API**，需要你自己的 API 金鑰。

## 步驟

1. 到 Google Cloud Console 建立（或選擇）專案，**綁定帳單帳戶**。
2. 「API 和服務」→ 啟用 **Map Tiles API**。
3. 「憑證」→ 建立 API 金鑰，然後**限制金鑰**：
   - API 限制：只允許 Map Tiles API。
   - 應用程式限制：HTTP 參照網址，填你部署的網址，例如 `https://<你的帳號>.github.io/*`。
     （本機測試可以暫時加 `http://localhost:8080/*`；用 `file://` 開不會帶 referrer，限制後會被拒。）
4. 打開手冊 → 右上「⚙」→ 貼上金鑰 → 儲存。底圖會自動換成 Google 衛星影像；要 3D 實景再勾選「Google 3D 實景（實驗性）」。

金鑰只存在那台裝置瀏覽器的 localStorage，不會寫進程式碼。**不要把金鑰 commit 進 repo。**

## Google 街景（丟小人）

把右下角的小人丟到路上，會直接開 **Google 街景**。

| 狀況 | 行為 | 需要什麼 |
|---|---|---|
| 沒有金鑰（預設） | 在新分頁開官方 Google 地圖的街景（`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=緯度,經度&heading=方向`） | 不需要任何設定 |
| 有金鑰、且勾選「有金鑰時嵌在頁面裡」 | 街景直接嵌在手冊頁面裡（Maps Embed API 的 `streetview` 模式） | 同一把金鑰要另外啟用 **Maps Embed API**（免費），金鑰的「API 限制」也要把它加進去 |
| 勾選「改用 3D 模擬街景」 | 不開 Google，站在手冊自己的 3D 地圖裡看（沒網路也能用） | 無 |

- 嵌入時如果畫面空白或顯示 Google 的錯誤訊息，通常是金鑰沒啟用 Maps Embed API 或 referrer 限制不符；上方列的「新分頁開啟 ↗」一定能用。
- 小琉球有些小路 Google 沒拍街景，會自動跳到最近有街景的位置。
- 瀏覽器若擋掉新分頁，畫面下方會留一張卡片，按「開啟 Google 街景 ↗」即可。

## 計價

Map Tiles API 依請求量計費、有免費額度，2D 與 3D 是不同 SKU。用之前先看 Google Maps Platform 的計價頁，並在 Cloud Console 設**預算警示**與**每日配額上限**。

## 運作方式（給開發者）

- 2D：`POST https://tile.googleapis.com/v1/createSession?key=…`（body 帶 `mapType: 'satellite'`、`language: zh-TW`、`region: TW`）→ 用回傳的 `session` 取 `/v1/2dtiles/{z}/{x}/{y}?session=…&key=…`，和 Esri 圖磚一樣直接畫進各地形圖塊的 canvas（`app.js` 4-6）。失敗就退回 Esri。
- 3D：`3d-tiles-renderer@0.5.4` 的 `TilesRenderer` ＋ `GoogleCloudAuthPlugin`（`autoRefreshToken`）＋ `GLTFExtensionsPlugin`（Draco）＋ `ReorientationPlugin`（以島中心為原點、Y 朝上）。外層 group 縮放 1/10 對齊「1 單位 = 10 m」；開啟時垂直誇張倍率改回 1；海平面先用 `GEOID_M = 19` 估計（`app.js` 第 13 章）。
- 兩者都必須在畫面上顯示 Google 標示（右下 `#attr`）。

> ⚠️ Google 2D／3D、以及「嵌在頁面裡的街景」這幾段程式**從未用真實金鑰測過**，第一次使用若有問題請回報錯誤訊息。

## 疑難排解

| 症狀 | 可能原因 |
|---|---|
| 「Google 拒絕建立工作階段（403）」 | 沒啟用 Map Tiles API、沒綁帳單，或 referrer 限制不符 |
| 「連不到圖磚伺服器」 | 在 claude.ai 頁面裡開（CSP 擋外部連線），或網路問題 |
| 3D 實景一片空白 | 金鑰問題，或要等一下讓圖磚串流；靠近島嶼會越來越清楚 |
| 3D 實景比標記高或低 | 海平面校正失敗，調 `CONFIG.GEOID_M` |
